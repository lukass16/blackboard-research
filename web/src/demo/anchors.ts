/**
 * Find a passage among a PDF page's text items and say which part of which items it covers. The page text is
 * normalized the way a reader sees it: line breaks become spaces, and a hyphen that splits a word at a line
 * end is dropped ("proto-" + "types" reads "prototypes").
 */

export type TextItem = { str: string; hasEOL?: boolean; transform: number[]; width: number; height?: number };

/** Part of one text item: characters `[start, end)` of `items[item].str`. */
export type Segment = { item: number; start: number; end: number };

type Normalized = { text: string; at: ({ item: number; char: number } | null)[] };

const space = (char: string) => /\s/.test(char);

export function normalizePage(items: TextItem[]): Normalized {
  const raw: { char: string; at: { item: number; char: number } | null }[] = [];
  items.forEach((item, index) => {
    for (let char = 0; char < item.str.length; char++)
      raw.push({ char: item.str[char], at: { item: index, char } });
    if (item.hasEOL) raw.push({ char: "\n", at: null });
  });
  let text = "";
  const at: Normalized["at"] = [];
  for (let i = 0; i < raw.length; i++) {
    const { char } = raw[i];
    if (char === "-" && raw[i + 1]?.char === "\n" && /[a-z]/.test(raw[i + 2]?.char ?? "")) {
      i += 1;
      continue;
    }
    if (space(char)) {
      if (text && !text.endsWith(" ")) {
        text += " ";
        at.push(raw[i].at);
      }
      continue;
    }
    text += char;
    at.push(raw[i].at);
  }
  return { text, at };
}

export const normalizeExcerpt = (excerpt: string) => excerpt.replace(/\s+/g, " ").trim();

/** The segments the passage covers, in reading order, or undefined when it is not on the page. */
export function findPassage(items: TextItem[], excerpt: string): Segment[] | undefined {
  const page = normalizePage(items);
  const needle = normalizeExcerpt(excerpt).toLowerCase();
  const start = page.text.toLowerCase().indexOf(needle);
  if (!needle || start < 0) return undefined;
  const segments: Segment[] = [];
  for (let i = start; i < start + needle.length; i++) {
    const at = page.at[i];
    if (!at) continue;
    const last = segments.at(-1);
    if (last && last.item === at.item && last.end === at.char) last.end = at.char + 1;
    else segments.push({ item: at.item, start: at.char, end: at.char + 1 });
  }
  return segments;
}

export type Rect = { x: number; y: number; w: number; h: number };

/** Rects in page pixels for each segment, merged per line. `matrix` is the page viewport's transform. */
export function segmentRects(
  items: TextItem[],
  segments: Segment[],
  matrix: number[],
  scale: number,
): Rect[] {
  const rects: Rect[] = [];
  for (const segment of segments) {
    const item = items[segment.item];
    const [a, b, c, d, e, f] = item.transform;
    const x = matrix[0] * e + matrix[2] * f + matrix[4];
    const y = matrix[1] * e + matrix[3] * f + matrix[5];
    const fontHeight = Math.hypot(c, d) * scale || Math.hypot(a, b) * scale;
    const perChar = (item.width * scale) / Math.max(1, item.str.length);
    const rect = {
      x: x + perChar * segment.start,
      y: y - fontHeight * 0.88,
      w: perChar * (segment.end - segment.start),
      h: fontHeight * 1.12,
    };
    const line = rects.at(-1);
    if (line && Math.abs(line.y - rect.y) < fontHeight * 0.4 && rect.x - (line.x + line.w) < perChar * 3) {
      line.w = rect.x + rect.w - line.x;
    } else rects.push(rect);
  }
  return rects;
}
