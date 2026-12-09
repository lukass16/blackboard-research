import { CODE_EXTENSIONS, languageFromExtension } from "./highlight-lang";

/** Which read-only viewer a project file gets. Pure, so the mapping is easy to test. */
export type ViewerKind = "note" | "pdf" | "image" | "code" | "other";

const IMAGE_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  ico: "image/x-icon",
};

const extensionOf = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";

export function viewerKind(name: string): ViewerKind {
  const extension = extensionOf(name);
  if (extension === "md") return "note";
  if (extension === "pdf") return "pdf";
  if (extension in IMAGE_MIME) return "image";
  return extension in CODE_EXTENSIONS ? "code" : "other";
}

export const imageMime = (name: string) => IMAGE_MIME[extensionOf(name)];
/** Highlighter key for this file. `text` means the code viewer with no colors. */
export const codeLanguage = languageFromExtension;

/** A NUL byte near the start is the usual tell for binary data. */
export function looksBinary(bytes: Uint8Array) {
  return bytes.subarray(0, 8192).includes(0);
}

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes;
  let unit = -1;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

/** Base64 from the core's `files/read` → bytes. */
export function decodeBase64(base64: string) {
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}
