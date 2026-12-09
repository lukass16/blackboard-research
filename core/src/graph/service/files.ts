import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { GraphError } from "../error.js";

/**
 * What `add` uploads: the files under a path the agent names, each known in the graph by a stable path
 * (`notes/a.md`) so the same folder added twice, from any machine, is the same rows. Pure of the network.
 */

export const MAX_FILE_BYTES = 50 * 1024 * 1024;

/** A file to upload: its path in the graph, where it is on disk, and the group it goes in. */
export type Upload = { path: string; abs: string; bytes: number; group?: string };
export type Skipped = { path: string; why: string };

/** Never uploaded from a folder: hidden files and the folders tools fill with generated files. */
const ALWAYS_IGNORED = [".*", "node_modules", "__pycache__"];

const TYPES: Record<string, string> = {
  md: "text/markdown",
  markdown: "text/markdown",
  txt: "text/plain",
  csv: "text/csv",
  html: "text/html",
  htm: "text/html",
  json: "application/json",
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  svg: "image/svg+xml",
};

/** Code is text, so the platform reads it. */
const CODE = new Set([
  "py",
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "go",
  "rs",
  "c",
  "h",
  "cpp",
  "java",
  "sh",
  "sql",
  "toml",
  "yaml",
  "yml",
  "tex",
  "rst",
]);

/** The type the platform stores. Anything not known is plain bytes, found by title only. */
export function contentType(file: string): string {
  const ext = path.extname(file).slice(1).toLowerCase();
  return TYPES[ext] ?? (CODE.has(ext) ? "text/plain" : "application/octet-stream");
}

/**
 * A `.gitignore`-style matcher: a name matches in any folder, a pattern with a slash from the folder's
 * root, `*` stays inside one name and `**` crosses folders. No negation. `relative` uses `/`.
 */
export function ignoreMatcher(patterns: string[]): (relative: string) => boolean {
  const rules = patterns
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#") && !line.startsWith("!"))
    .map((line) => {
      const anchored = line.startsWith("/") || line.replace(/\/$/, "").includes("/");
      const body = line.replace(/^\/|\/$/g, "");
      const source = body
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*\*/g, "\0")
        .replace(/\*/g, "[^/]*")
        .replace(/\0/g, ".*");
      // A match on a folder covers everything inside it.
      return new RegExp(`${anchored ? "^" : "(^|/)"}${source}(/|$)`);
    });
  return (relative) => rules.some((rule) => rule.test(relative));
}

/** Every file a target names. A file is taken as named. A folder is walked, minus what its `.gitignore` and the always-ignored list skip. */
export async function collectFiles(
  target: string,
  cwd: string,
  group?: string,
): Promise<{ files: Upload[]; skipped: Skipped[] }> {
  const root = path.resolve(cwd, target);
  const info = await stat(root).catch(() => undefined);
  if (!info) throw new GraphError(`No file or folder ${target}. A web link starts with https://.`, 4);
  const files: Upload[] = [];
  const skipped: Skipped[] = [];
  const name = path.basename(root);
  const take = (abs: string, graphPath: string, bytes: number, taken?: string) => {
    if (bytes === 0) skipped.push({ path: graphPath, why: "empty" });
    else if (bytes > MAX_FILE_BYTES) skipped.push({ path: graphPath, why: "over 50 MB" });
    else files.push({ path: graphPath, abs, bytes, group: taken });
  };
  if (info.isFile()) {
    take(root, name, info.size, group);
    return { files, skipped };
  }

  const ignored = ignoreMatcher([
    ...ALWAYS_IGNORED,
    ...(await readFile(path.join(root, ".gitignore"), "utf8").catch(() => "")).split("\n"),
  ]);
  async function walk(dir: string, relative: string) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = relative ? `${relative}/${entry.name}` : entry.name;
      if (ignored(rel)) skipped.push({ path: `${name}/${rel}`, why: "ignored" });
      else if (entry.isSymbolicLink()) skipped.push({ path: `${name}/${rel}`, why: "symlink" });
      else if (entry.isDirectory()) await walk(path.join(dir, entry.name), rel);
      else if (entry.isFile()) {
        // A subfolder is a subgroup, so the folder tree becomes the group tree.
        const sub = path.posix.dirname(rel);
        const into = group ? (sub === "." ? group : `${group}/${sub}`) : undefined;
        take(
          path.join(dir, entry.name),
          `${name}/${rel}`,
          (await stat(path.join(dir, entry.name))).size,
          into,
        );
      }
    }
  }
  await walk(root, "");
  return { files, skipped };
}

/** Paths of the other uploaded files a Markdown file links to: `[x](other.md)` and `[[other]]`. */
export function linkedPaths(from: string, text: string, uploaded: Set<string>): string[] {
  const found = new Set<string>();
  for (const [, raw] of text.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
    if (/^[a-z][a-z0-9+.-]*:|^#/i.test(raw)) continue;
    const target = path.posix.normalize(
      path.posix.join(path.posix.dirname(from), decodeURI(raw.split(/[#?]/)[0])),
    );
    if (uploaded.has(target)) found.add(target);
  }
  for (const [, name] of text.matchAll(/\[\[([^\]|#]+)/g)) {
    const wanted = name.trim().toLowerCase();
    const matches = [...uploaded].filter((file) => {
      const lower = file.toLowerCase();
      return lower === wanted || path.posix.basename(lower, path.posix.extname(lower)) === wanted;
    });
    if (matches.length === 1) found.add(matches[0]);
  }
  found.delete(from);
  return [...found];
}
