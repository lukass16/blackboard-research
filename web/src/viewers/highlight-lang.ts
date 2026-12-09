/**
 * Which highlighter a file extension or a markdown fence asks for.
 * `text` is shown in the code viewer with no colors. An unknown name stays plain.
 */

/** A slice of source. `className` is empty for text the highlighter left alone. */
export type HighlightSpan = { text: string; className: string };

/** File extension → highlighter key. Notes (`.md`) are not in here. */
export const CODE_EXTENSIONS: Record<string, string> = {
  py: "python",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  ts: "typescript",
  tsx: "typescript",
  json: "json",
  toml: "toml",
  yaml: "yaml",
  yml: "yaml",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  c: "c",
  h: "c",
  cpp: "cpp",
  cc: "cpp",
  hpp: "cpp",
  cu: "cpp",
  java: "java",
  rs: "rust",
  go: "go",
  r: "r",
  jl: "julia",
  sql: "sql",
  css: "css",
  html: "html",
  htm: "html",
  xml: "xml",
  tex: "stex",
  sty: "stex",
  bib: "stex",
  diff: "diff",
  patch: "diff",
  ini: "properties",
  cfg: "properties",
  txt: "text",
  csv: "text",
  log: "text",
};

/** Fence words that are not file extensions (` ```python `, ` ```markdown `). */
const FENCE_NAMES: Record<string, string> = {
  ...CODE_EXTENSIONS,
  python: "python",
  javascript: "javascript",
  typescript: "typescript",
  shell: "shell",
  markdown: "markdown",
  md: "markdown",
  latex: "stex",
  rust: "rust",
  cxx: "cpp",
  "c++": "cpp",
};

const extensionOf = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";

/** Highlighter key for a project file, including `text` for plain files. */
export function languageFromExtension(name: string): string | undefined {
  return CODE_EXTENSIONS[extensionOf(name)];
}

/**
 * Highlighter key for a fence info string (`ts`, `{.python}`, `c++`).
 * Plain-text extensions and unknown names return nothing, so the fence stays uncolored.
 */
export function languageFromFence(info: string | undefined): string | undefined {
  if (!info) return undefined;
  const word = info
    .trim()
    .split(/\s+/)[0]
    ?.replace(/^\{|\}$/g, "")
    .replace(/^\./, "")
    .toLowerCase();
  if (!word) return undefined;
  const key = FENCE_NAMES[word];
  if (!key || key === "text") return undefined;
  return key;
}
