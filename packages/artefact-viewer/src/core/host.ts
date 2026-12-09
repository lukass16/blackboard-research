import type { LibName } from "./frame-doc.js";

/**
 * Everything the viewer needs from the app around it. The package imports nothing from any host, so
 * embedding it elsewhere means writing this one object. Saving is not here: the viewer reports each edit
 * (`onAnnotate`) and the host decides where the file goes.
 */
export type ArtefactHost = {
  /** The text of each library an artefact links as `lilac:lib/<name>`. Unknown or missing names are dropped. */
  loadLibs(names: LibName[]): Promise<Partial<Record<LibName, string>>>;
  /** Open an `http(s)` or `mailto` link outside the frame, in the user's browser. */
  openLink(href: string): void;
};
