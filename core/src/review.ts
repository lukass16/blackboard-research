import type { Project } from "./project.js";

/** Every note's text at one moment, by relative path. */
export type NoteSnapshot = Map<string, string>;

/**
 * What agent turns changed in notes, for the UI to mark. The agent writes the file directly; this
 * only remembers each note's text from before, so a block can be kept or reverted afterwards.
 */
export function openReview(project: Project) {
  // Note path → its text before the unreviewed agent edits. One baseline per note.
  const before = new Map<string, string>();

  async function snapshot(): Promise<NoteSnapshot> {
    const notes: NoteSnapshot = new Map();
    for (const path of await project.listNotes()) notes.set(path, await project.readNote(path));
    return notes;
  }

  return {
    snapshot,

    /** After a turn: notes that differ from `start` gain a baseline. An older baseline stays, so edits accumulate. */
    async finish(start: NoteSnapshot) {
      const changed: Record<string, string> = {};
      for (const [path, text] of await snapshot()) {
        const original = start.get(path) ?? "";
        if (original === text) continue;
        if (!before.has(path)) before.set(path, original);
        changed[path] = before.get(path) ?? original;
      }
      return changed;
    },

    list: () => Object.fromEntries(before),

    /** The editor resolved some blocks: `baseline` is what is still unreviewed, or null when nothing is. */
    set(path: string, baseline: string | null) {
      if (baseline === null) before.delete(path);
      else before.set(path, baseline);
    },
  };
}
