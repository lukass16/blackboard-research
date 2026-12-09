// Annotation data: what a reader marks on an artefact, stored in the artefact itself so a copied or
// exported file keeps its marks. Pure, so it is unit-tested without a DOM and a server can run it too.

/** A spot on the page: the element reached by child indexes from `<body>`, and a position inside its box. */
export type Point = { path: number[]; fx: number; fy: number };

type Base = {
  id: string;
  /** ISO time the mark was made. */
  at: string;
  by?: string;
};

export type Annotation = Base &
  // Text selected on the page, found again by its words and the words around it. A highlight with a
  // `comment` is a text comment: one shape, so it reads, merges and documents as one.
  (
    | { kind: "highlight"; quote: string; prefix: string; suffix: string; comment?: string; color?: string }
    // A text box placed on the page. `size` is its font size in px.
    | { kind: "text"; point: Point; text: string; size?: number; color?: string }
    // A freehand stroke. Both axes are in page widths, so the stroke scales as the page narrows;
    // `width` is the pen width in px.
    | { kind: "ink"; points: [number, number][]; width?: number; color?: string }
  );

export type AnnotationOp =
  | { type: "add"; annotation: Annotation }
  | { type: "update"; annotation: Annotation }
  | { type: "remove"; id: string };

/** One entry of the block as stored: the fields this version knows, and any it does not, untouched. */
export type AnnotationItem = { id: string; [field: string]: unknown };

// The note above the block teaches an agent that has never seen the format. It sits right before the block
// and is removed with it.
const NOTE = `<!-- Lilac annotations: what a person marked in this file. One JSON item per line, so
rg '"kind":\\s*"highlight"' prints every highlight with its quote and comment. Read it, never edit it, and keep
this block byte for byte. -->`;
const BLOCK =
  /(?:<!-- Lilac annotations:[\s\S]*?-->\s*)?<script\b[^>]*\bid\s*=\s*["']lilac-annotations["'][^>]*>[\s\S]*?<\/script>\s*/i;
const BLOCK_BODY = /<script\b[^>]*\bid\s*=\s*["']lilac-annotations["'][^>]*>([\s\S]*?)<\/script>/i;
/** Written by `v2`; a block of any version reads. */
const FORMAT_VERSION = 2;
/** Fields reserved for agent proposals. No writer accepts them yet, but every writer keeps them. */
const RESERVED = ["state", "proposedBy", "reason", "cite"];
const KNOWN = new Set([
  "id",
  "kind",
  "at",
  "by",
  "quote",
  "prefix",
  "suffix",
  "comment",
  "text",
  "color",
  "point",
  "size",
  "points",
  "width",
]);
const MAX_TEXT = 4000;
const MAX_POINTS = 5000;

const isString = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length <= max;
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
// Colors are written into the frame's stylesheet, so only plain hex is accepted: nothing else can slip in.
export const isColor = (value: unknown): value is string =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
const isOptionalSize = (value: unknown) =>
  value === undefined || (isNumber(value) && value > 0 && value <= 200);

/** A shape check for marks that arrive from a file or a frame, which may hold anything. */
export function isAnnotation(value: unknown): value is Annotation {
  const a = value as Record<string, unknown> | null;
  if (!a || typeof a !== "object" || !isString(a.id, 64) || !a.id || !isString(a.at, 40)) return false;
  if (a.by !== undefined && !isString(a.by, 200)) return false;
  if (RESERVED.some((field) => field in a)) return false;
  switch (a.kind) {
    case "highlight":
      return (
        isString(a.quote, MAX_TEXT) &&
        !!a.quote &&
        isString(a.prefix, MAX_TEXT) &&
        isString(a.suffix, MAX_TEXT) &&
        (a.comment === undefined || isString(a.comment, MAX_TEXT)) &&
        (a.color === undefined || isColor(a.color))
      );
    case "text": {
      const point = a.point as Point | undefined;
      return (
        isString(a.text, MAX_TEXT) &&
        isOptionalSize(a.size) &&
        (a.color === undefined || isColor(a.color)) &&
        Array.isArray(point?.path) &&
        point.path.every((index) => Number.isInteger(index) && index >= 0) &&
        isNumber(point.fx) &&
        isNumber(point.fy)
      );
    }
    case "ink":
      return (
        Array.isArray(a.points) &&
        isOptionalSize(a.width) &&
        (a.color === undefined || isColor(a.color)) &&
        a.points.length <= MAX_POINTS &&
        a.points.every((p) => Array.isArray(p) && p.length === 2 && isNumber(p[0]) && isNumber(p[1]))
      );
    default:
      return false;
  }
}

/** Old kinds read as the current ones: pins and notes as text boxes, a highlight's `text` as its comment. */
const upgradeLegacy = (value: unknown) => {
  const a = value as { kind?: unknown; text?: unknown; comment?: unknown } | null;
  if (a?.kind === "comment" || a?.kind === "note") return { ...a, kind: "text" };
  if (a?.kind === "highlight" && a.comment === undefined && a.text !== undefined) {
    const { text, ...rest } = a;
    return { ...rest, comment: text };
  }
  return value;
};

/** Every entry (an object with a string `id`) in a file's `lilac-annotations` block, as stored. A broken block reads as empty. */
export function readAnnotationItems(html: string): AnnotationItem[] {
  try {
    const parsed: unknown = JSON.parse(BLOCK_BODY.exec(html)?.[1] ?? "null");
    const items = (parsed as { items?: unknown } | null)?.items;
    return Array.isArray(items)
      ? items.filter(
          (item): item is AnnotationItem => typeof (item as AnnotationItem | null)?.id === "string",
        )
      : [];
  } catch {
    return [];
  }
}

/** The marks this version understands. Entries it does not (a bad mark, a proposal) read as absent. */
export const readAnnotations = (html: string): Annotation[] =>
  readAnnotationItems(html).map(upgradeLegacy).filter(isAnnotation);

/** The file without its annotation block: what the artefact itself is, and what the frame runs. */
export const stripAnnotations = (html: string) => html.replace(BLOCK, "");

/**
 * The file with `items` as its block, replacing the old one. The block goes at the end of the head (else the
 * body, else the end), one item per line, and an empty list leaves no block. `<` is escaped so no text can
 * close the tag.
 */
export function writeAnnotations(html: string, items: AnnotationItem[]) {
  const bare = stripAnnotations(html);
  if (items.length === 0) return bare;
  const lines = items.map((item) => JSON.stringify(item).replace(/</g, "\\u003c")).join(",\n");
  const block = `${NOTE}\n<script type="application/json" id="lilac-annotations">\n{"v":${FORMAT_VERSION},"items":[\n${lines}\n]}\n</script>\n`;
  const at = [/<\/head>/i, /<\/body>/i]
    .map((tag) => tag.exec(bare)?.index)
    .find((index) => index !== undefined);
  return at === undefined ? bare + block : bare.slice(0, at) + block + bare.slice(at);
}

/** An edit applied to stored entries. An updated entry keeps the fields this version does not know. */
export function applyOp(items: AnnotationItem[], op: AnnotationOp): AnnotationItem[] {
  if (op.type === "add") return [...items.filter((a) => a.id !== op.annotation.id), op.annotation];
  if (op.type === "remove") return items.filter((a) => a.id !== op.id);
  return items.map((old) => {
    if (old.id !== op.annotation.id) return old;
    const unknown = Object.entries(old).filter(([field]) => !KNOWN.has(field));
    return { ...op.annotation, ...Object.fromEntries(unknown) };
  });
}

/** One edit applied to a file's own marks. A host calls this on the latest copy of the file, then saves it. */
export const annotateHtml = (html: string, op: AnnotationOp) =>
  writeAnnotations(html, applyOp(readAnnotationItems(html), op));

const sameItem = (a?: AnnotationItem, b?: AnnotationItem) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Merge two copies of a file's marks mark by mark, by `id`, against `base` (the marks at the last sync). A
 * side that changed or removed a mark wins over a side that left it alone. If both changed it, `theirs`
 * wins, and a change beats a removal, so a merge never loses a mark someone just edited. Order follows
 * `theirs`, then marks only `ours` has.
 */
export function mergeMarks(
  base: AnnotationItem[],
  ours: AnnotationItem[],
  theirs: AnnotationItem[],
): AnnotationItem[] {
  const byId = (items: AnnotationItem[]) => new Map(items.map((item) => [item.id, item]));
  const [was, mine, theirsById] = [byId(base), byId(ours), byId(theirs)];
  const ids = new Set([...theirsById.keys(), ...mine.keys()]);
  const merged: AnnotationItem[] = [];
  for (const id of ids) {
    const [b, o, t] = [was.get(id), mine.get(id), theirsById.get(id)];
    const kept = sameItem(o, t) || sameItem(b, o) ? t : sameItem(b, t) ? o : (t ?? o);
    if (kept) merged.push(kept);
  }
  return merged;
}
