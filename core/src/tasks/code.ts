import type { TrackedTaskKind } from "../protocol.js";

/**
 * A codeword: one word, or two joined by a hyphen, in lowercase (`damping`, `gamma-fit`). It names the
 * subject of a task, and `$code` in a message refers to the task. People read it as `Damping`.
 */
const TASK_CODE = /^[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)?$/;
const CODE_MAX = 32;
export const isCodeword = (code: string) => TASK_CODE.test(code) && code.length <= CODE_MAX;

// Words that never name a subject.
const FILLER = new Set(
  "the a an to of for and or in on at by as is are be how what why when which where who does do did can could should will would we with from into than this that it its".split(
    " ",
  ),
);

/** The codeword as it is stored: lowercase, without the `$` of a reference. */
export function checkCode(input: string): string {
  const code = input.trim().replace(/^\$/, "").toLowerCase();
  if (!isCodeword(code))
    throw new Error(
      `"${input.trim()}" is not a codeword. Use one word, or two joined by a hyphen, like damping or gamma-fit.`,
    );
  return code;
}

/**
 * A codeword made from the sentence, for a task that was given none. It is the first word that names
 * something, or that word joined with a later one when it is taken. A goal starts with its verb, which is
 * skipped: "Understand how damping shapes the motion" gives `damping`.
 */
export function codeFromText(text: string, kind: TrackedTaskKind, taken: (code: string) => boolean): string {
  const words = (text.toLowerCase().match(/[a-z][a-z0-9]*/g) ?? []).filter((word) => !FILLER.has(word));
  const subjects = kind === "goal" && words.length > 1 ? words.slice(1) : words;
  const candidates = subjects.flatMap((first, at) => [
    first,
    ...subjects.slice(at + 1).map((second) => `${first}-${second}`),
  ]);
  const free = candidates.find((code) => code.length <= CODE_MAX && !taken(code));
  if (free) return free;
  const base = (subjects[0] ?? "task").slice(0, CODE_MAX - 3);
  for (let n = 2; ; n++) if (!taken(`${base}${n}`)) return `${base}${n}`;
}
