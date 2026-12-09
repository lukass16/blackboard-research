import type { Run } from "@lilac/core/protocol";

/** Something named in chat text that opens a workspace window. */
export type InspectTarget =
  | { kind: "file"; path: string }
  | { kind: "question"; id: string }
  | { kind: "finding"; id: string }
  | { kind: "run"; id: string }
  | { kind: "source"; id: string }
  | { kind: "thread"; id: string };

/** A stretch of chat text: plain, or a reference the user can click. */
export type Segment = { text: string } | { target: InspectTarget; label: string };

// `kind:id` names a record. The other half is a project-relative path (`src/fit.py`, `./notes/a.md`).
// `#id` names a thread. An id starts with a letter, so `#175` and `#e6e6e6`-style numbers never match, and
// only a known id links (see parseRefs). Not after a word, `/`, or `&`, so a URL fragment stays text.
const REF =
  /\b(finding|question|source|run):([\w-]+)|(?<![\w#&/])#([A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*)|(?:\.{1,2}\/)?(?:[\w-]+\/)*[\w.-]+\.[A-Za-z]{1,8}\b/g;

// A bare name is a file only with one of these. That keeps `notes.md` and skips a host like `example.com`.
const BARE_EXT =
  /^(?:md|markdown|py|pyi|ts|tsx|js|jsx|mjs|cjs|json|css|toml|rs|go|yml|yaml|txt|html|svg|sh|mdx|csv|xml|sql|ipynb)$/i;

/** Project-relative only: skip a URL tail and a path that starts at `/`. */
function isProjectPath(text: string, index: number, raw: string): boolean {
  if (text[index - 1] === "/") return false;
  if (/:\/\/\S*$/.test(text.slice(0, index))) return false;
  if (raw.includes("/")) return true;
  const ext = raw.split(".").pop() ?? "";
  return BARE_EXT.test(ext);
}

/**
 * File paths and threads always open. Research records and runs open only with Experimental on,
 * because those windows are hidden with the same switch.
 */
export function shownInspect(target: InspectTarget, experimental: boolean): boolean {
  return experimental || target.kind === "file" || target.kind === "thread";
}

/** Split chat text into plain stretches and references: project paths, `kind:id` records, known run names, and known `#thread` ids. */
export function parseRefs(text: string, runs: Run[], threads: readonly string[] = []): Segment[] {
  const names = runs.map((run) => run.name).filter(Boolean);
  const pattern = names.length
    ? new RegExp(
        `${REF.source}|${names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")}`,
        "g",
      )
    : REF;
  const segments: Segment[] = [];
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    const [raw, kind, id, tag] = match;
    const run = runs.find((item) => item.name === raw);
    const thread = tag ? threads.find((item) => item.toLowerCase() === tag.toLowerCase()) : undefined;
    // An unknown `#tag`, a URL, or an absolute path stays ordinary text, even when it ends in a file name.
    if (tag && !thread) continue;
    if (!tag && !(kind && id) && !run && !isProjectPath(text, index, raw)) continue;
    if (index > cursor) segments.push({ text: text.slice(cursor, index) });
    if (thread) segments.push({ target: { kind: "thread", id: thread }, label: `#${thread}` });
    else if (kind && id) segments.push({ target: { kind: kind as "finding", id }, label: id });
    else if (run) segments.push({ target: { kind: "run", id: run.id }, label: run.name });
    else segments.push({ target: { kind: "file", path: raw }, label: raw });
    cursor = index + raw.length;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor) });
  return segments;
}
