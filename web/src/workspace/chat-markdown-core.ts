import type { Run } from "@lilac/core/protocol";
import { middleEllipsis } from "./chat";
import { type InspectTarget, parseRefs } from "./inspect";

/** One piece of a line: prose, emphasis, code, a link, math, or a project path. */
export type Inline =
  | { kind: "text"; text: string }
  | { kind: "bold"; text: string }
  | { kind: "italic"; text: string }
  | { kind: "code"; text: string }
  | { kind: "link"; text: string; href: string }
  | { kind: "math"; text: string }
  | { kind: "ref"; label: string; title: string; target: InspectTarget };

export type ListItem = { inlines: Inline[]; blocks: ChatBlock[]; checked?: boolean };

/** A compact block. Lists and code stay separate from the sentences around them. */
export type ChatBlock =
  | { kind: "p"; inlines: Inline[] }
  | { kind: "h"; level: 1 | 2 | 3; inlines: Inline[] }
  | { kind: "ul" | "ol"; items: ListItem[] }
  | { kind: "blockquote"; blocks: ChatBlock[] }
  | { kind: "hr" }
  | { kind: "table"; header: Inline[][]; rows: Inline[][][] }
  | { kind: "pre"; code: string; lang?: string }
  | { kind: "math"; text: string };

const PATH_LABEL = 42;

/** What a reference can name: the runs, and the thread ids that exist. */
type Refs = { runs: Run[]; threads: readonly string[] };

/** Block javascript: and other non-web schemes; http(s) and mailto only. */
export function safeHref(raw: string): string | undefined {
  const href = raw.trim();
  if (!href || /[\s<>"']/.test(href)) return undefined;
  const lower = href.toLowerCase();
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("data:") ||
    lower.startsWith("vbscript:") ||
    lower.startsWith("file:")
  ) {
    return undefined;
  }
  if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) return href;
  return undefined;
}

/**
 * Streamed steps were joined with no gap (`state.Ready`).
 * A short word ending in punctuation, then a capital, is the next step.
 * Abbreviations like `Dr.Smith` stay put.
 */
export function separateSteps(text: string): string {
  return text.replace(/([a-z]{3,}[.!?])([A-Z])/g, "$1\n\n$2");
}

/** Markdown the channel actually receives: structure, emphasis, code, links, and fenced blocks. */
export function chatBlocks(text: string, runs: Run[] = [], threads: readonly string[] = []): ChatBlock[] {
  const refs = { runs, threads };
  const blocks: ChatBlock[] = [];
  for (const part of splitTopLevel(text)) {
    if (part.kind === "pre") blocks.push({ kind: "pre", code: part.code, lang: part.lang });
    else if (part.kind === "math") blocks.push({ kind: "math", text: part.text });
    else blocks.push(...blocksFromProse(separateSteps(part.text), refs));
  }
  return blocks;
}

function splitTopLevel(
  text: string,
): Array<
  | { kind: "prose"; text: string }
  | { kind: "pre"; code: string; lang?: string }
  | { kind: "math"; text: string }
> {
  const parts: Array<
    | { kind: "prose"; text: string }
    | { kind: "pre"; code: string; lang?: string }
    | { kind: "math"; text: string }
  > = [];
  const re = /```([^\n`]*)\n([\s\S]*?)```|\$\$([\s\S]+?)\$\$/g;
  let cursor = 0;
  for (const match of text.matchAll(re)) {
    const index = match.index ?? 0;
    if (index > cursor) parts.push({ kind: "prose", text: text.slice(cursor, index) });
    if (match[0].startsWith("```")) {
      const lang = (match[1] ?? "").trim();
      parts.push({
        kind: "pre",
        code: (match[2] ?? "").replace(/\n$/, ""),
        lang: lang || undefined,
      });
    } else {
      parts.push({ kind: "math", text: (match[3] ?? "").trim() });
    }
    cursor = index + match[0].length;
  }
  if (cursor < text.length || parts.length === 0) parts.push({ kind: "prose", text: text.slice(cursor) });
  return parts;
}

function blocksFromProse(text: string, refs: Refs): ChatBlock[] {
  const lines = text.split("\n");
  const blocks: ChatBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const raw = lines[index];
    const line = raw.trimEnd();
    const trimmed = line.trim();

    if (!trimmed) {
      index++;
      continue;
    }

    if (isHr(trimmed)) {
      blocks.push({ kind: "hr" });
      index++;
      continue;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (heading?.[1] && heading[2]) {
      const level = Math.min(heading[1].length, 3) as 1 | 2 | 3;
      blocks.push({ kind: "h", level, inlines: parseInlines(heading[2], refs) });
      index++;
      continue;
    }

    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (index < lines.length) {
        const q = lines[index].trim();
        if (!q.startsWith(">")) break;
        quoteLines.push(q.replace(/^>\s?/, ""));
        index++;
      }
      blocks.push({ kind: "blockquote", blocks: blocksFromProse(quoteLines.join("\n"), refs) });
      continue;
    }

    if (isTableRow(trimmed) && index + 1 < lines.length && isTableSep(lines[index + 1].trim())) {
      const header = parseTableRow(trimmed, refs);
      index += 2;
      const rows: Inline[][][] = [];
      while (index < lines.length && isTableRow(lines[index].trim())) {
        rows.push(parseTableRow(lines[index].trim(), refs));
        index++;
      }
      blocks.push({ kind: "table", header, rows });
      continue;
    }

    const list = readList(lines, index, refs);
    if (list) {
      blocks.push(list.block);
      index = list.next;
      continue;
    }

    const para: string[] = [];
    while (index < lines.length) {
      const next = lines[index].trim();
      if (
        !next ||
        isHr(next) ||
        /^#{1,3}\s+/.test(next) ||
        next.startsWith(">") ||
        (isTableRow(next) && isTableSep(lines[index + 1]?.trim() ?? "")) ||
        listLine(next)
      ) {
        break;
      }
      para.push(next);
      index++;
    }
    const joined = para.join(" ").trim();
    if (joined) blocks.push({ kind: "p", inlines: parseInlines(joined, refs) });
  }

  return blocks;
}

function isHr(line: string): boolean {
  return /^(-{3,}|\*{3,}|_{3,})\s*$/.test(line);
}

function isTableRow(line: string): boolean {
  return line.includes("|") && /^\|?.+\|.+/.test(line);
}

function isTableSep(line: string): boolean {
  return /^\|?[\s:-]+\|[\s|:-]+$/.test(line);
}

function parseTableRow(line: string, refs: Refs): Inline[][] {
  return line
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => parseInlines(cell.trim(), refs));
}

function listLine(line: string): boolean {
  return /^[-*]\s+/.test(line) || /^\d+\.\s+/.test(line) || /^[-*]\s+\[[ xX]\]\s+/.test(line);
}

function listIndent(raw: string): number {
  const leading = raw.match(/^(\s*)/)?.[1] ?? "";
  return leading.replace(/\t/g, "  ").length;
}

function readList(lines: string[], start: number, refs: Refs): { block: ChatBlock; next: number } | null {
  const first = lines[start];
  if (!listLine(first.trim())) return null;
  const baseIndent = listIndent(first);
  const ordered = /^\s*\d+\.\s+/.test(first);
  const items: ListItem[] = [];
  let index = start;

  while (index < lines.length) {
    const raw = lines[index];
    const trimmed = raw.trim();
    if (!trimmed) {
      index++;
      continue;
    }
    const indent = listIndent(raw);
    if (indent < baseIndent) break;
    if (indent > baseIndent) break;

    const task = /^[-*]\s+\[([ xX])\]\s+(.+)$/.exec(trimmed);
    const bullet = /^[-*]\s+(.+)$/.exec(trimmed);
    const num = /^\d+\.\s+(.+)$/.exec(trimmed);
    const itemText = task?.[2] ?? bullet?.[1] ?? num?.[1];
    if (!itemText) break;
    if (num && !ordered) break;
    if ((bullet || task) && ordered) break;

    const item: ListItem = {
      inlines: parseInlines(itemText, refs),
      blocks: [],
      checked: task ? task[1].toLowerCase() === "x" : undefined,
    };
    index++;

    const nestedLines: string[] = [];
    while (index < lines.length) {
      const peek = lines[index];
      if (!peek.trim()) {
        nestedLines.push("");
        index++;
        continue;
      }
      const peekIndent = listIndent(peek);
      if (peekIndent <= baseIndent) break;
      nestedLines.push(peek.slice(Math.min(peekIndent, baseIndent + 2)));
      index++;
    }
    if (nestedLines.some((row) => row.trim())) {
      item.blocks = blocksFromProse(nestedLines.join("\n"), refs);
    }
    items.push(item);
  }

  return { block: { kind: ordered ? "ol" : "ul", items }, next: index };
}

function parseInlines(source: string, refs: Refs): Inline[] {
  const inlines: Inline[] = [];
  const pattern =
    /(\$\$[\s\S]+?\$\$|\$[^$\n]+\$)|(`[^`\n]+`)|(\*\*[^*]+\*\*)|(\*[^*\n]+\*)|(_[^_\n]+_)|(\[[^\]]+\]\([^)\s]+\))/g;
  let cursor = 0;
  for (const match of source.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > cursor) pushText(inlines, source.slice(cursor, index), refs);
    const token = match[0];
    if (token.startsWith("$$") && token.endsWith("$$")) {
      inlines.push({ kind: "math", text: token.slice(2, -2).trim() });
    } else if (token.startsWith("$") && token.endsWith("$")) {
      inlines.push({ kind: "math", text: token.slice(1, -1).trim() });
    } else if (token.startsWith("`")) inlines.push({ kind: "code", text: token.slice(1, -1) });
    else if (token.startsWith("**")) inlines.push({ kind: "bold", text: token.slice(2, -2) });
    else if (token.startsWith("*")) inlines.push({ kind: "italic", text: token.slice(1, -1) });
    else if (token.startsWith("_")) inlines.push({ kind: "italic", text: token.slice(1, -1) });
    else {
      const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token);
      if (link?.[1] && link[2]) {
        const href = safeHref(link[2]);
        if (href) inlines.push({ kind: "link", text: link[1], href });
        else pushText(inlines, link[1], refs);
      }
    }
    cursor = index + token.length;
  }
  if (cursor < source.length) pushText(inlines, source.slice(cursor), refs);
  return inlines;
}

function pushText(inlines: Inline[], text: string, refs: Refs) {
  for (const segment of parseRefs(text, refs.runs, refs.threads)) {
    if ("text" in segment) {
      if (segment.text) inlines.push({ kind: "text", text: segment.text });
      continue;
    }
    const title = segment.label;
    const label = segment.target.kind === "file" ? middleEllipsis(title, PATH_LABEL) : title;
    inlines.push({ kind: "ref", label, title, target: segment.target });
  }
}
