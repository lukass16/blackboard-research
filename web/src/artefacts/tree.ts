import type { ArtefactEntry } from "@lilac/core/protocol";

// How artefacts show in the sidebar: one Artefacts group instead of a folder of `.html` files.
// Pure, so the rules are unit-tested without React.

/** An artefact file the group shows, so the plain tree leaves it out. Other files in `artefacts/` stay. */
const isGroupedFile = (path: string) =>
  path.startsWith("artefacts/") &&
  path.toLowerCase().endsWith(".html") &&
  path.split("/").every((part) => !part.startsWith("."));

/** The tree's files without the ones the Artefacts group shows. */
export const treeFiles = (files: string[]) => files.filter((path) => !isGroupedFile(path));

/** Every artefact for the group, kept or not, matching the sidebar search on title or path. */
export const groupEntries = (entries: ArtefactEntry[], needle: string) =>
  entries.filter(
    (entry) => entry.title.toLowerCase().includes(needle) || entry.path.toLowerCase().includes(needle),
  );
