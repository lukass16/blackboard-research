/** One `@name` block. The name is still raw; the roster decides whether it is a member. */
export type RawMention = {
  name: string;
  text: string;
  doneWhen?: string;
  /** Raw names on this same line-start list, this name included. */
  with: string[];
};

/** `@` names at the start of one line, and the words that follow the list. */
export type MentionRun = { names: string[]; rest: string };

// A roster name: a letter, then letters, digits, "_" or "-".
const NAME = /^@([A-Za-z][A-Za-z0-9_-]*)/;
// The same name without its `@`, for a list like "@Theory, Numerics and Reviewer".
const BARE = /^([A-Za-z][A-Za-z0-9_-]*)/;
// Punctuation after a name, including an em dash, is not part of the name.
const TRAIL = /^[.,:;!?\u2014\u2013-]+/;
// A stop condition is its own line, same strictness as a mention.
const DONE = /(?:^|\n)done-when:[ \t]*([\s\S]*)$/i;

/**
 * Commas, spaces, and the word "and" between names. The next name has its own `@`, or is a bare
 * roster name after a comma or "and". A space alone never adds a bare name, so in
 * "@Theory Numerics said hi" Numerics is only a word. Stays put when the next word is the message.
 */
function separatorToMention(
  line: string,
  index: number,
  isMember?: (name: string) => boolean,
): { index: number; bare: boolean } | undefined {
  let i = index;
  let moved = false;
  let listed = false;
  while (i < line.length) {
    const punct = TRAIL.exec(line.slice(i));
    if (punct) {
      i += punct[0].length;
      moved = true;
      listed ||= punct[0].includes(",");
      continue;
    }
    if (line[i] === " " || line[i] === "\t") {
      i += 1;
      moved = true;
      continue;
    }
    const and = /^and(?![A-Za-z0-9_-])/i.exec(line.slice(i));
    if (and) {
      i += and[0].length;
      moved = true;
      listed = true;
      continue;
    }
    break;
  }
  if (moved && line[i] === "@") return { index: i, bare: false };
  const bare = BARE.exec(line.slice(i))?.[1];
  if (listed && bare && isMember?.(bare)) return { index: i, bare: true };
  return undefined;
}

/** Drop the dash or comma that closes the name list. The words after it are the ask. */
function bodyStart(line: string, index: number): number {
  let i = index;
  while (i < line.length) {
    const punct = TRAIL.exec(line.slice(i));
    if (punct) {
      i += punct[0].length;
      continue;
    }
    if (line[i] === " " || line[i] === "\t") {
      i += 1;
      continue;
    }
    break;
  }
  return i;
}

/**
 * Several `@` names may share the start of one line.
 * Commas, spaces, and "and" separate them. Later `@` on the line are the ask, not more recipients.
 * With `isMember`, a comma list of roster names after the first `@` counts too: "@Theory, Numerics do x".
 */
export function parseMentionRun(line: string, isMember?: (name: string) => boolean): MentionRun | undefined {
  if (!line.startsWith("@")) return undefined;
  const names: string[] = [];
  const seen = new Set<string>();
  let i = 0;
  let bare = false;
  while (i < line.length) {
    const match = (bare ? BARE : NAME).exec(line.slice(i));
    const name = match?.[1];
    if (!match || !name) break;
    const key = name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      names.push(name);
    }
    i += match[0].length;
    const next = separatorToMention(line, i, isMember);
    if (next === undefined) {
      i = bodyStart(line, i);
      break;
    }
    i = next.index;
    bare = next.bare;
  }
  if (names.length === 0) return undefined;
  return { names, rest: line.slice(i).trim() };
}

/**
 * Split a message into the text before any mention and the mentions that start a line.
 * Names on one line share the following text until the next line-start list.
 */
export function splitMentions(
  text: string,
  isMember?: (name: string) => boolean,
): { preamble: string; mentions: RawMention[] } {
  const preamble: string[] = [];
  const blocks: Array<{ names: string[]; lines: string[] }> = [];
  let current: { names: string[]; lines: string[] } | undefined;

  // CRLF leaves a trailing `\r` that `$` will not cross, so a Windows paste would miss every `@`.
  for (const line of text.split(/\r\n|\n|\r/)) {
    const run = parseMentionRun(line, isMember);
    if (run) {
      current = { names: run.names, lines: run.rest ? [run.rest] : [] };
      blocks.push(current);
    } else if (current) current.lines.push(line);
    else preamble.push(line);
  }

  return {
    preamble: preamble.join("\n").trim(),
    mentions: blocks.flatMap((block) => {
      const body = block.lines.join("\n").trim();
      const done = DONE.exec(body);
      const mentionText = !done || done.index === undefined ? body : body.slice(0, done.index).trim();
      const doneWhen = done?.[1]?.trim();
      return block.names.map((name) => ({
        name,
        text: mentionText,
        ...(doneWhen !== undefined ? { doneWhen } : {}),
        with: block.names,
      }));
    }),
  };
}
