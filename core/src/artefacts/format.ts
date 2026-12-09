import path from "node:path";

/**
 * Where artefacts live. An artefact is one self-contained `.html` file; the format (the metadata block and
 * the marks) is owned by `@lilac/artefact-viewer`, so this core and the app read a file the same way.
 */

/** Notes and kept views. Visible, so they show in the file tree and go in git like any project file. */
export const ARTEFACTS_DIR = "artefacts";
/** Fresh views an agent posted in the chat. Hidden until the user keeps one. */
export const VIEWS_DIR = path.join(".lilac", "views");

/** A graph row's artefact, `.lilac/graphs/<graph>/artefacts/<row>.html`. The Knowledge window opens and annotates it. */
const GRAPH_ARTEFACT = /^\.lilac\/graphs\/[^/]+\/artefacts\/[^/]+\.html$/i;
export const isGraphArtefactPath = (relative: string) =>
  GRAPH_ARTEFACT.test(relative.split(path.sep).join("/"));

/** The most a graph artefact may weigh, as on the platform. A note or view an agent writes stays under 2 MB. */
export const MAX_GRAPH_ARTEFACT_BYTES = 50 * 1024 * 1024;

/**
 * An `.html` file lilac lists as an artefact: under `artefacts/` (not in a hidden subfolder), or directly
 * in `.lilac/views/`. A graph row's artefact is not listed, but its changes are reported like any artefact's.
 */
export function isArtefactPath(relative: string) {
  if (path.extname(relative).toLowerCase() !== ".html") return false;
  if (isGraphArtefactPath(relative)) return true;
  const [top, ...rest] = relative.split(path.sep);
  if (top === ARTEFACTS_DIR) return rest.length > 0 && rest.every((part) => !part.startsWith("."));
  return path.dirname(relative) === VIEWS_DIR;
}
