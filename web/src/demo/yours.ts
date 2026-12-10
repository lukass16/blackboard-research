/**
 * The reader's own read of a claim: their wording in place of Blackboard's, a note, or both. It sits beside
 * Blackboard's verdict and never replaces it.
 */

import { createContext, useContext } from "react";

export type Yours = { text?: string; note?: string };
export type YourReads = Readonly<Record<string, Yours>>;

/** Saves an edit. Wording equal to Blackboard's and an empty note count as no edit at all. */
export function saveRead(reads: YourReads, claim: string, original: string, text: string, note: string) {
  const wording = text.trim().replace(/\s+/g, " ");
  const next: Yours = {
    ...(wording && wording !== original ? { text: wording } : {}),
    ...(note.trim() ? { note: note.trim() } : {}),
  };
  const { [claim]: _, ...rest } = reads;
  return Object.keys(next).length ? { ...rest, [claim]: next } : rest;
}

/** Which editor is open: a claim, in one card or on the paper. Only one at a time. */
export type Editing = { claim: string; where: string };

export type Edits = {
  reads: YourReads;
  editing?: Editing;
  edit: (editing?: Editing) => void;
  save: (claim: string, original: string, text: string, note: string) => void;
};

export const EditsContext = createContext<Edits>({ reads: {}, edit: () => {}, save: () => {} });

export const useEdits = () => useContext(EditsContext);
