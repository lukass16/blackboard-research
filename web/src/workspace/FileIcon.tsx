import type { FileKind } from "./file-kind";

// A page outline with a folded corner: the base of every document-like icon.
const PAGE = "M4 2h5l3 3v8.5a.5.5 0 0 1-.5.5h-7a.5.5 0 0 1-.5-.5v-11a.5.5 0 0 1 .5-.5zM9 2v3h3";

// What each kind draws, in a 16x16 box. A page kind adds a small glyph inside the page.
const GLYPHS: Record<FileKind, string[]> = {
  folder: [
    "M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.4 1.5h5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z",
  ],
  "folder-open": [
    "M2 12V4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.4 1.5h5A1.5 1.5 0 0 1 14 6v1.5",
    "M2 12.5 3.8 8.2a1 1 0 0 1 .92-.62H14.5l-1.7 4.5a1.5 1.5 0 0 1-1.4.9H3.5A1.5 1.5 0 0 1 2 12.5z",
  ],
  image: ["M2.5 3.5h11v9h-11z", "M2.5 11l3-3 2.5 2.5 2-2 3.5 3", "M10.6 5.2h.01"],
  lock: ["M4.5 7.5h7v5.5h-7z", "M6 7.5V5.5a2 2 0 0 1 4 0v2"],
  markdown: [PAGE, "M5.5 11.5V8.5l1.2 1.4 1.2-1.4v3M10.2 8.5v3m-1-1 1 1 1-1"],
  code: [PAGE, "M5.8 8l1.8 1.4-1.8 1.4M8.8 11.2h1.6"],
  config: [
    PAGE,
    "M7 7.8c-.8 0-1 .4-1 1v.4c0 .5-.3.8-.7.9.4.1.7.4.7.9v.4c0 .6.2 1 1 1M9 7.8c.8 0 1 .4 1 1v.4c0 .5.3.8.7.9-.4.1-.7.4-.7.9v.4c0 .6-.2 1-1 1",
  ],
  bib: [PAGE, "M5.6 8.4h1.8v2H5.6zM8.8 8.4h1.8v2H8.8z"],
  // A paper: the page with a solid badge across it (BADGES), tinted red in CSS.
  pdf: [PAGE],
  // The same mark as the Artefacts group (shell/Icon.tsx `artefact`).
  artefact: ["M3 2.5h10v11H3z", "M6.5 6 5 8l1.5 2", "M9.5 6 11 8l-1.5 2"],
  file: [PAGE],
};

// Filled shapes drawn over a kind's outline, so the kind reads at a glance at sidebar size.
const BADGES: Partial<Record<FileKind, string>> = {
  pdf: "M2.5 8.5h9a.5.5 0 0 1 .5.5v3a.5.5 0 0 1-.5.5h-9a.5.5 0 0 1-.5-.5V9a.5.5 0 0 1 .5-.5z",
};

/** Small line icon per file kind; CSS tints each kind with the theme accent palette. */
export function FileIcon({ kind }: { kind: FileKind }) {
  const badge = BADGES[kind];
  return (
    <svg className="file-icon" data-kind={kind} width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      {badge ? <path d={badge} fill="currentColor" /> : null}
      {GLYPHS[kind].map((d) => (
        <path
          key={d}
          d={d}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}
