import { codeword, type TrackedTask } from "../protocol.js";

/** The parts of a brief, in this order, each as a `## ` heading. A brief has no others. */
export const BRIEF_PARTS = ["Goal", "Done looks like", "Out of scope", "Known so far", "Watch for"];
// An agent's change to the first three waits for a person. The last two it keeps up to date on its own.
const PERSON_PARTS = 3;
export const BRIEF_MAX = 4_000;
export const BRIEF_WHY_MAX = 200;
/** The change log keeps this many lines, newest last. */
export const BRIEF_CHANGES_MAX = 50;

/** The text under each heading of a brief, in `BRIEF_PARTS` order. */
export function readBrief(text: string): string[] {
  const parts = text
    .split(/^## +/m)
    .slice(1)
    .map((part) => {
      const [heading = "", ...body] = part.split("\n");
      return { heading: heading.trim(), body: body.join("\n").trim() };
    });
  if (parts.map((part) => part.heading).join("\n") !== BRIEF_PARTS.join("\n"))
    throw new Error(
      `A brief has these parts in this order, each as a "## " heading: ${BRIEF_PARTS.join(", ")}.`,
    );
  const empty = parts.find((part) => !part.body);
  if (empty) throw new Error(`The part "${empty.heading}" is empty`);
  return parts.map((part) => part.body);
}

const formatBrief = (bodies: readonly string[]) =>
  BRIEF_PARTS.map((heading, index) => `## ${heading}\n${bodies[index]}`).join("\n\n");

/** A brief as it is stored: all five parts, none empty, in the standard layout. */
export function checkBrief(input: string): string {
  const text = formatBrief(readBrief(input.trim()));
  if (text.length > BRIEF_MAX) throw new Error(`A brief is at most ${BRIEF_MAX} characters`);
  return text;
}

/** Goal, Done looks like and Out of scope from `owned`, and the rest from `rest`. */
export function mergeBrief(owned: string, rest: string): string {
  const [fromOwned, fromRest] = [readBrief(owned), readBrief(rest)];
  return formatBrief([...fromOwned.slice(0, PERSON_PARTS), ...fromRest.slice(PERSON_PARTS)]);
}

/** Whether `change` differs from `brief` in a part only a person may change. */
export function changesPersonParts(brief: string, change: string): boolean {
  return readBrief(brief)
    .slice(0, PERSON_PARTS)
    .some((body, index) => body !== readBrief(change)[index]);
}

/** The accepted brief of a task as a block for an agent's prompt, or `undefined` when it has none. */
export function renderBrief(task: TrackedTask): string | undefined {
  return task.brief ? `Brief of $${codeword(task.code)}:\n${task.brief.text}` : undefined;
}
