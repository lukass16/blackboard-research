// The neutral page an artefact frame starts from. Pure string work, so it is unit-tested without a DOM.

/** Lora first, then system serifs. Hosts bundle Lora; without it the page falls back to the serif beside it. */
export const READING_FONT = 'Lora, Georgia, "Iowan Old Style", Palatino, "Times New Roman", serif';

/**
 * A plain floor for HTML that styles nothing: white page, dark text, reading font. The app's theme never
 * reaches the frame, so a page looks the same in light and dark Lilac; an artefact that wants a dark mode
 * implements it itself. Everything is in `:where()`, which has no specificity, so any rule the artefact
 * writes wins. Media shrinks to the frame instead of overflowing it.
 */
export const FRAME_BASE = `
:where(:root) { --lilac-reading-font: ${READING_FONT}; }
:where(html) { background: #ffffff; color: #1c1b16; color-scheme: light; font-family: var(--lilac-reading-font); font-size: 14px; line-height: 1.55; }
:where(body) { margin: 0; padding: 1rem 1.25rem; overflow-wrap: anywhere; }
:where(a) { color: #2457c5; }
:where(h1, h2, h3, h4) { line-height: 1.25; }
:where(h1) { font-size: 1.45em; }
:where(h2) { font-size: 1.2em; }
:where(h3, h4) { font-size: 1.05em; }
:where(code, pre, kbd, samp) { font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace; font-size: 0.85em; background: rgba(0, 0, 0, 0.05); border-radius: 4px; }
:where(pre) { padding: 0.8em 1em; overflow-x: auto; }
:where(pre code) { font-size: 1em; }
:where(table) { border-collapse: collapse; }
:where(th, td) { padding: 0.35em 0.6em; border-bottom: 1px solid #d8d6d0; text-align: left; }
:where(hr) { border: none; border-top: 1px solid #d8d6d0; }
:where(img, video, canvas, svg) { max-width: 100%; }
:where(img, video) { height: auto; }
`;

/**
 * The base as one style tag. `reading` swaps the reading font (e.g. a sans choice); `fontFaces` carries the
 * host's `@font-face` rules, since the frame cannot fetch anything.
 */
export function baseStyle(reading?: { font?: string; fontFaces?: string }) {
  const faces = reading?.fontFaces ? `${reading.fontFaces}\n` : "";
  const override = reading?.font ? `:where(:root) { --lilac-reading-font: ${reading.font}; }\n` : "";
  return `<style>${faces}${FRAME_BASE}${override}</style>`;
}
