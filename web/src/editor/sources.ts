import type { Source } from "@lilac/core/protocol";
import { useSyncExternalStore } from "react";

/**
 * The project's cached papers, shared by citation hovers in the editor and the sources list.
 * The app fills it from the core; a note itself holds only ids.
 */
let sources: Source[] = [];
const listeners = new Set<() => void>();

export function setSources(next: Source[]) {
  sources = next;
  for (const listener of listeners) listener();
}

export function useSources(): Source[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => sources,
  );
}

/** "Lovelace", "Lovelace & Eiffel", or "Lovelace et al." */
export function authorsShort(authors: string[]) {
  const family = (name: string) => name.split(/\s+/).pop() ?? name;
  if (authors.length === 0) return "Unknown";
  if (authors.length === 1) return family(authors[0] as string);
  if (authors.length === 2) return `${family(authors[0] as string)} & ${family(authors[1] as string)}`;
  return `${family(authors[0] as string)} et al.`;
}
