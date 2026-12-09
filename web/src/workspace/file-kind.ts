import { codeLanguage } from "../viewers/viewer-kind";

/** Which icon a project file gets. Pure, so the mapping is easy to test. */
export type FileKind =
  | "folder"
  | "folder-open"
  | "markdown"
  | "code"
  | "config"
  | "bib"
  | "image"
  | "lock"
  | "pdf"
  | "artefact"
  | "file";

const BY_EXTENSION: Record<string, FileKind> = {
  md: "markdown",
  py: "code",
  toml: "config",
  yaml: "config",
  yml: "config",
  json: "config",
  bib: "bib",
  png: "image",
  jpg: "image",
  jpeg: "image",
  svg: "image",
  gif: "image",
  webp: "image",
  lock: "lock",
  pdf: "pdf",
  // HTML is the standard artefact format.
  html: "artefact",
  htm: "artefact",
};

export function fileKind(name: string, folder = false, open = false): FileKind {
  if (folder) return open ? "folder-open" : "folder";
  // The viewers' language table decides which other files are source code.
  return BY_EXTENSION[name.split(".").pop()?.toLowerCase() ?? ""] ?? (codeLanguage(name) ? "code" : "file");
}
