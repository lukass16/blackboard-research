import type { LibName } from "@lilac/artefact-viewer";

// Each library as raw text, split into its own chunk so the app only loads the ones an artefact uses.
const SOURCES: Record<LibName, () => Promise<{ default: string }>> = {
  "artefact.css": () => import("@lilac/artefact-viewer/artefact.css?raw"),
  // The app already loads KaTeX's fonts and the frame copies those @font-face rules (frame-style.ts).
  // KaTeX's own rules use relative urls that do not resolve in a frame, and would win, so they go.
  "katex.css": () =>
    import("katex/dist/katex.min.css?raw").then((css) => ({
      default: css.default.replace(/@font-face\s*\{[^}]*\}/g, ""),
    })),
  "katex.js": () => import("katex/dist/katex.min.js?raw"),
  "plotly.js": () => import("plotly.js-dist-min/plotly.min.js?raw"),
  "d3.js": () => import("d3/dist/d3.min.js?raw"),
  "mermaid.js": () => import("mermaid/dist/mermaid.min.js?raw"),
};

const loaded = new Map<LibName, Promise<string>>();

/** The text of each named library, loaded once per app session. */
export async function loadLibs(names: LibName[]): Promise<Partial<Record<LibName, string>>> {
  const texts = await Promise.all(
    names.map((name) => {
      let text = loaded.get(name);
      if (!text) {
        text = SOURCES[name]().then((module) => module.default);
        loaded.set(name, text);
      }
      return text;
    }),
  );
  return Object.fromEntries(names.map((name, index) => [name, texts[index]]));
}
