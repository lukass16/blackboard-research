import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  attachmentMime,
  attachmentRole,
  attachmentWarning,
  MAX_ATTACHMENT_BYTES,
  PASTE_INLINE_CHARS,
  type PromptFileBlock,
  safeAttachmentName,
} from "./attachment-prompt.js";
import { isInside, resolveInProject } from "./project.js";
import type { ChannelAttachment, InboundAttachment } from "./protocol.js";

/** Where files from outside the project land. Gitignored, and shown in the file tree. */
export const ATTACHMENT_DIR = path.join(".lilac", "attachments");

type StageLimits = {
  maxBytes?: number;
  warnBytes?: number;
  inlineChars?: number;
};

/**
 * Copy dropped files into the project, or keep a project path as-is.
 * Reads only the path or bytes the caller named. Nothing else on disk.
 */
export async function stageAttachments(
  root: string,
  items: InboundAttachment[],
  limits: StageLimits = {},
): Promise<ChannelAttachment[]> {
  const projectRoot = await realpath(root);
  const maxBytes = limits.maxBytes ?? MAX_ATTACHMENT_BYTES;
  const inlineChars = limits.inlineChars ?? PASTE_INLINE_CHARS;
  const staged: ChannelAttachment[] = [];
  for (const item of items) {
    staged.push(await stageOne(projectRoot, item, maxBytes, limits.warnBytes, inlineChars));
  }
  return staged;
}

async function stageOne(
  root: string,
  item: InboundAttachment,
  maxBytes: number,
  warnBytes: number | undefined,
  inlineChars: number,
): Promise<ChannelAttachment> {
  if (item.kind === "paste") return stagePaste(root, item.text, maxBytes, warnBytes, inlineChars);
  if (item.kind === "bytes") return stageBytes(root, item.name, item.base64, maxBytes, warnBytes);
  return stagePath(root, item.path, maxBytes, warnBytes);
}

async function stagePaste(
  root: string,
  text: string,
  maxBytes: number,
  warnBytes: number | undefined,
  inlineChars: number,
): Promise<ChannelAttachment> {
  const bytes = Buffer.from(text, "utf8");
  assertSize("Pasted text", bytes.length, maxBytes);
  const warning = attachmentWarning(bytes.length, warnBytes);
  if (text.length <= inlineChars) {
    return { name: "Pasted text", bytes: bytes.length, mime: "text/plain", role: "paste", text, warning };
  }
  const saved = await writeAttachment(root, "paste.txt", bytes);
  return { ...saved, role: "paste", warning };
}

async function stageBytes(
  root: string,
  name: string,
  base64: string,
  maxBytes: number,
  warnBytes: number | undefined,
): Promise<ChannelAttachment> {
  const safe = safeAttachmentName(name);
  if (base64.length > maxBytes * 2) assertSize(safe, maxBytes + 1, maxBytes);
  const bytes = Buffer.from(base64, "base64");
  assertSize(safe, bytes.length, maxBytes);
  if (bytes.length === 0 && base64.trim() !== "") throw new Error(`${safe} is not valid base64`);
  const saved = await writeAttachment(root, safe, bytes);
  return { ...saved, warning: attachmentWarning(bytes.length, warnBytes) };
}

async function stagePath(
  root: string,
  requested: string,
  maxBytes: number,
  warnBytes: number | undefined,
): Promise<ChannelAttachment> {
  if (!requested || requested.includes("\0")) throw new Error("Invalid attachment path");
  const real = await realpath(path.resolve(requested)).catch(() => {
    throw new Error(`Cannot read attachment ${path.basename(requested)}`);
  });
  const info = await stat(real);
  if (!info.isFile()) throw new Error(`${path.basename(real)} is not a file`);
  assertSize(path.basename(real), info.size, maxBytes);
  const name = path.basename(real);
  const role = attachmentRole(name);
  const inside = projectRelative(root, real);
  const warning = attachmentWarning(info.size, warnBytes);
  if (inside) {
    return { name, path: inside, bytes: info.size, mime: attachmentMime(name, role), role, warning };
  }
  // One file, the one the user named. The copy is what the agent is allowed to read.
  const saved = await writeAttachment(root, name, await readFile(real));
  return { ...saved, warning };
}

async function writeAttachment(root: string, name: string, bytes: Buffer): Promise<ChannelAttachment> {
  const safe = safeAttachmentName(name);
  const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
  const relative = path.join(ATTACHMENT_DIR, `${hash}-${safe}`).split(path.sep).join("/");
  const { file } = await resolveInProject(root, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, bytes);
  const role = attachmentRole(safe);
  return { name: safe, path: relative, bytes: bytes.length, mime: attachmentMime(safe, role), role };
}

function projectRelative(root: string, file: string): string | undefined {
  if (!isInside(root, file) || file === root) return undefined;
  return path.relative(root, file).split(path.sep).join("/");
}

function assertSize(name: string, bytes: number, maxBytes: number) {
  if (bytes <= maxBytes) return;
  throw new Error(`${name} is ${bytes} bytes, over the ${maxBytes} byte attachment limit`);
}

/**
 * A worker's checkout is not the project root. Copy staged attachments into that
 * checkout so the same project-relative path is readable there.
 */
export async function materializeAttachment(projectRoot: string, cwd: string, file: ChannelAttachment) {
  if (!file.path?.startsWith(".lilac/attachments/")) return;
  const { file: source } = await resolveInProject(projectRoot, file.path);
  const dest = path.resolve(cwd, file.path);
  if (!isInside(cwd, dest)) throw new Error(`Attachment path escapes the agent directory: ${file.path}`);
  if (path.resolve(source) === path.resolve(dest)) return;
  await mkdir(path.dirname(dest), { recursive: true });
  await copyFile(source, dest);
}

/**
 * Image blocks and PDF file references.
 * Image bytes come from the project copy. A PDF link points at the file in `cwd`
 * after it has been copied there, so a worker can open it.
 */
export async function attachmentContentBlocks(
  projectRoot: string,
  cwd: string,
  files: ChannelAttachment[],
): Promise<PromptFileBlock[]> {
  const blocks: PromptFileBlock[] = [];
  for (const file of files) {
    if (!file.path) continue;
    if (file.role === "image") {
      const { file: abs } = await resolveInProject(projectRoot, file.path);
      blocks.push({ type: "image", data: (await readFile(abs)).toString("base64"), mimeType: file.mime });
    } else if (file.role === "pdf") {
      const linked = await readableCopy(projectRoot, cwd, file.path);
      blocks.push({
        type: "resource_link",
        uri: pathToFileURL(linked).href,
        name: file.name,
        mimeType: "application/pdf",
        size: file.bytes,
      });
    }
  }
  return blocks;
}

async function readableCopy(projectRoot: string, cwd: string, relative: string) {
  const inCwd = path.resolve(cwd, relative);
  if (isInside(cwd, inCwd)) {
    const found = await stat(inCwd).then(
      () => true,
      () => false,
    );
    if (found) return inCwd;
  }
  return (await resolveInProject(projectRoot, relative)).file;
}
