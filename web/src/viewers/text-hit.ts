/** Which glyphs on a page sit inside the excerpt a claim was cut from. */

export type Glyph = { text: string; left: number; top: number; width: number; height: number };

const norm = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

/** Indexes of glyphs that cover the start of `excerpt`. Empty when the page does not contain it. */
export function hitSpan(glyphs: Glyph[], excerpt: string): number[] {
  const needle = norm(excerpt).slice(0, 64);
  if (needle.length < 12) return [];
  let acc = "";
  const starts: number[] = [];
  for (const glyph of glyphs) {
    starts.push(acc.length);
    acc += `${norm(glyph.text)} `;
  }
  const at = acc.indexOf(needle);
  if (at < 0) return [];
  const end = at + needle.length;
  return glyphs.flatMap((_, index) => {
    const from = starts[index] ?? 0;
    const to = index + 1 < starts.length ? starts[index + 1] : acc.length;
    return to > at && from < end ? [index] : [];
  });
}
