import { type Language, StreamLanguage, type StreamParser } from "@codemirror/language";
import { classHighlighter, highlightCode } from "@lezer/highlight";
import { type HighlightSpan, languageFromFence } from "./highlight-lang";

/**
 * Syntax highlighting comes from CodeMirror. Each language is its own chunk, loaded the first
 * time a file or a fence asks for it, so startup does not pay for Python and Rust together.
 * Chat fences and the file viewer share these parsers and the `tok-*` classes in viewers.css.
 */

/** Past this, a fence stays plain. The file viewer colors by viewport instead of this cap. */
export const MAX_HIGHLIGHT_CHARS = 50_000;

const legacy =
  (load: () => Promise<StreamParser<unknown>>): (() => Promise<Language>) =>
  async () =>
    StreamLanguage.define(await load());

const LOADERS: Record<string, () => Promise<Language>> = {
  python: legacy(async () => (await import("@codemirror/legacy-modes/mode/python")).python),
  javascript: legacy(async () => (await import("@codemirror/legacy-modes/mode/javascript")).javascript),
  typescript: legacy(async () => (await import("@codemirror/legacy-modes/mode/javascript")).typescript),
  json: legacy(async () => (await import("@codemirror/legacy-modes/mode/javascript")).json),
  toml: legacy(async () => (await import("@codemirror/legacy-modes/mode/toml")).toml),
  yaml: legacy(async () => (await import("@codemirror/legacy-modes/mode/yaml")).yaml),
  shell: legacy(async () => (await import("@codemirror/legacy-modes/mode/shell")).shell),
  c: legacy(async () => (await import("@codemirror/legacy-modes/mode/clike")).c),
  cpp: legacy(async () => (await import("@codemirror/legacy-modes/mode/clike")).cpp),
  java: legacy(async () => (await import("@codemirror/legacy-modes/mode/clike")).java),
  rust: legacy(async () => (await import("@codemirror/legacy-modes/mode/rust")).rust),
  go: legacy(async () => (await import("@codemirror/legacy-modes/mode/go")).go),
  r: legacy(async () => (await import("@codemirror/legacy-modes/mode/r")).r),
  julia: legacy(async () => (await import("@codemirror/legacy-modes/mode/julia")).julia),
  sql: legacy(async () => (await import("@codemirror/legacy-modes/mode/sql")).standardSQL),
  css: legacy(async () => (await import("@codemirror/legacy-modes/mode/css")).css),
  html: legacy(async () => (await import("@codemirror/legacy-modes/mode/xml")).html),
  xml: legacy(async () => (await import("@codemirror/legacy-modes/mode/xml")).xml),
  stex: legacy(async () => (await import("@codemirror/legacy-modes/mode/stex")).stex),
  diff: legacy(async () => (await import("@codemirror/legacy-modes/mode/diff")).diff),
  properties: legacy(async () => (await import("@codemirror/legacy-modes/mode/properties")).properties),
  // No legacy markdown mode. This Lezer grammar is the one extra chunk, and only for markdown.
  markdown: async () => (await import("@codemirror/lang-markdown")).markdownLanguage,
};

const languages = new Map<string, Promise<Language | undefined>>();

/** The language extension for a key from `highlight-lang`, or none when the key is unknown. */
export function loadLanguage(key: string | undefined): Promise<Language | undefined> {
  if (!key || key === "text") return Promise.resolve(undefined);
  const load = LOADERS[key];
  if (!load) return Promise.resolve(undefined);
  let pending = languages.get(key);
  if (!pending) {
    pending = load().catch((error: unknown) => {
      languages.delete(key);
      throw error;
    });
    languages.set(key, pending);
  }
  return pending;
}

/**
 * Color a fence. Returns null when the language is unknown or the text is too long to
 * highlight on the main thread. The file viewer does not use this. CodeMirror colors
 * only the lines in view.
 */
export async function highlightSpans(
  text: string,
  info: string | undefined,
): Promise<HighlightSpan[] | null> {
  if (!text || text.length > MAX_HIGHLIGHT_CHARS) return null;
  const key = languageFromFence(info) ?? (info && LOADERS[info] ? info : undefined);
  if (!key) return null;
  const language = await loadLanguage(key);
  if (!language) return null;
  const spans: HighlightSpan[] = [];
  const push = (chunk: string, className: string) => {
    if (!chunk) return;
    const last = spans.at(-1);
    if (last && last.className === className) last.text += chunk;
    else spans.push({ text: chunk, className });
  };
  highlightCode(text, language.parser.parse(text), classHighlighter, push, () => push("\n", ""));
  return spans;
}
