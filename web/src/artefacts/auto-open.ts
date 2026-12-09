import type { ArtefactEntry } from "@lilac/core/protocol";

// When an agent writes a new artefact, the Artefacts window opens on it by itself, unless that would
// interrupt the user. Pure, so the rules are unit-tested without React.

/** The newest entry whose path was not listed before. Nothing on the first list, so a launch opens nothing. */
export const newestNewArtefact = (known: string[] | undefined, entries: ArtefactEntry[]) =>
  known && entries.find((entry) => !known.includes(entry.path));

/** The part of a DOM element this needs, so tests need no DOM. */
type Focused = { tagName: string; value?: string; isContentEditable?: boolean } | null;

/** The user is mid-typing: a text field holds an unsent draft, or an editor has focus. */
export const isTyping = (focused: Focused) =>
  focused?.isContentEditable === true ||
  ((focused?.tagName === "TEXTAREA" || focused?.tagName === "INPUT") && !!focused.value);
