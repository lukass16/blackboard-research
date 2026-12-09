import type { ChannelAttachment } from "./protocol.js";

/** Hard cap at the core boundary. A bigger file is refused, not copied. */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
/** Still accepted, but the chip and the staged file carry a warning. */
export const WARN_ATTACHMENT_BYTES = 8 * 1024 * 1024;
/** A paste over this many characters becomes a composer chip instead of input text. */
export const PASTE_CHIP_CHARS = 500;
/** A paste of at least this many lines becomes a chip, even when it is short. */
export const PASTE_CHIP_LINES = 10;
/** Pastes larger than this are saved under `.lilac/attachments/` and referenced by path. */
export const PASTE_INLINE_CHARS = 100_000;

const IMAGE_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

/** Image bytes or a PDF the agent can open. Other files stay a path in the prompt text. */
export type PromptFileBlock =
  | { type: "image"; data: string; mimeType: string }
  | { type: "resource_link"; uri: string; name: string; mimeType: string; size: number };

export function formatAttachmentBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0B";
  const kb = 1024;
  const mb = kb * 1024;
  if (bytes < kb) return `${Math.round(bytes)}B`;
  const amount = bytes < mb ? bytes / kb : bytes / mb;
  const unit = bytes < mb ? "KB" : "MB";
  const rounded = amount < 10 ? amount.toFixed(1) : String(Math.round(amount));
  return `${rounded.endsWith(".0") ? rounded.slice(0, -2) : rounded}${unit}`;
}

export function attachmentWarning(bytes: number, warnBytes = WARN_ATTACHMENT_BYTES): string | undefined {
  if (bytes < warnBytes) return undefined;
  return `Large file (${formatAttachmentBytes(bytes)}). The agent may only see part of it.`;
}

/** Basename only. Slashes and `..` never become a destination path. */
export function safeAttachmentName(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? "";
  // Drop control characters before the safe-name filter. A regex range trips the linter.
  const visible = [...base].filter((char) => char.charCodeAt(0) > 31).join("");
  const cleaned = visible
    .replace(/[^\w.\- ()[\]]+/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 80);
  if (!cleaned || cleaned === "." || cleaned === "..") return "file";
  return cleaned;
}

export function fileExtension(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

export function attachmentRole(name: string): "image" | "pdf" | "file" {
  const ext = fileExtension(name);
  if (ext === "pdf") return "pdf";
  if (ext in IMAGE_MIME) return "image";
  return "file";
}

export function attachmentMime(name: string, role: ChannelAttachment["role"]): string {
  if (role === "pdf") return "application/pdf";
  if (role === "paste") return "text/plain";
  if (role === "image") return IMAGE_MIME[fileExtension(name)] ?? "application/octet-stream";
  return "application/octet-stream";
}

export function pasteLineCount(text: string): number {
  if (!text) return 0;
  return text.split(/\r\n|\n|\r/).length;
}

/** Long clipboard text becomes a chip. Short text still inserts into the input. */
export function isLongPaste(text: string): boolean {
  return text.length > PASTE_CHIP_CHARS || pasteLineCount(text) >= PASTE_CHIP_LINES;
}

/** Chip label. `1,240` lines reads as a count, not a dump of the paste. */
export function pasteChipLabel(lines: number): string {
  return `Pasted text, ${lines.toLocaleString("en-US")} ${lines === 1 ? "line" : "lines"}`;
}

/** Drop image blocks when the agent did not advertise image prompts. Paths stay in the text. */
export function blocksForAgent<T extends { type: string }>(blocks: T[], supportsImages: boolean): T[] {
  if (supportsImages) return blocks;
  return blocks.filter((block) => block.type !== "image");
}

function fence(lang: string, text: string): string {
  const runs = text.match(/`+/g) ?? [];
  const ticks = runs.reduce((longest, run) => Math.max(longest, run.length), 2);
  const mark = "`".repeat(ticks + 1);
  return `${mark}${lang}\n${text}\n${mark}`;
}

/**
 * What the agent reads in the prompt. Every file is a project-relative path.
 * A modest paste is a fenced block. A huge paste is the saved file's path.
 */
export function attachmentPromptBlock(files: ChannelAttachment[]): string {
  const lines: string[] = [];
  const linked = files.filter((file) => file.path && file.role !== "paste");
  const pasteFiles = files.filter((file) => file.role === "paste" && file.path && !file.text);
  const pastes = files.filter((file) => file.role === "paste" && file.text);
  if (linked.length > 0) {
    lines.push("Attached files (read these project-relative paths with your tools):");
    for (const file of linked) lines.push(`- ${file.name} (${file.path})`);
  }
  for (const file of pasteFiles) lines.push(`Pasted text saved at ${file.path}. Read that file.`);
  for (const file of pastes) {
    if (file.text) lines.push(`Pasted text:\n${fence("pasted", file.text)}`);
  }
  return lines.join("\n");
}
