import type { ArtefactHost } from "@lilac/artefact-viewer";
import { loadLibs } from "./libs";

/**
 * Lilac's side of the artefact viewer package: the libraries it bundles and how a link opens.
 * Everything the package needs from the app is here, so the package itself imports nothing from Lilac.
 */
export const lilacHost: ArtefactHost = {
  loadLibs,
  // The desktop shell sends window.open to the default browser. A browser opens a new tab.
  openLink: (href) => window.open(href, "_blank", "noopener,noreferrer"),
};
