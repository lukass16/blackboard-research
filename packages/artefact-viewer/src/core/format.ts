// The artefact file format, read side: what an artefact says about itself, and its headings. Pure and
// isomorphic (no DOM, no Node), so a server and a browser read a file the same way.

export type ArtefactType = "note" | "view";

/** What the metadata block may say. Everything is optional: any HTML file is a valid artefact. */
export type ArtefactMeta = {
  id?: string;
  type: ArtefactType;
  title: string;
  createdBy?: string;
  createdAt?: string;
  /** Format 2: what a paper says about itself. Tags and links between rows stay in the graph row. */
  authors?: string[];
  published?: string;
  source?: ArtefactSource;
};

/** Where an artefact came from: the paper's link, the PDF it was made from, and what made it. */
export type ArtefactSource = { link?: string; pdfSha256?: string; converter?: string };

const META_BLOCK = /<script\b[^>]*\bid\s*=\s*["']lilac-artefact["'][^>]*>([\s\S]*?)<\/script>/i;
const TITLE = /<title\b[^>]*>([\s\S]*?)<\/title>/i;

/** The few entities a `<title>` or heading usually carries. */
const decodeEntities = (text: string) =>
  text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");

/**
 * The metadata of one file, from the JSON block in its head. A file without a readable block is a `view`,
 * so a host never offers to edit HTML it did not write. The title falls back to `<title>`, then to
 * `fallbackTitle` (the host's file name).
 */
export function readMeta(html: string, fallbackTitle: string): ArtefactMeta {
  let block: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(META_BLOCK.exec(html)?.[1] ?? "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      block = parsed as Record<string, unknown>;
  } catch {
    // A broken block reads as no block. The file still opens.
  }
  const text = (key: string) =>
    typeof block[key] === "string" && block[key].trim() ? block[key].trim() : undefined;
  const authors = Array.isArray(block.authors)
    ? block.authors.filter((name): name is string => typeof name === "string" && !!name.trim())
    : [];
  const source = block.source as Record<string, unknown> | undefined;
  const sourceText = (key: string) =>
    typeof source?.[key] === "string" && source[key] ? source[key] : undefined;
  const link = sourceText("link");
  const pdfSha256 = sourceText("pdfSha256");
  const converter = sourceText("converter");
  return {
    id: text("id"),
    type: block.type === "note" ? "note" : "view",
    title: text("title") ?? (decodeEntities(TITLE.exec(html)?.[1]?.trim() ?? "") || fallbackTitle),
    createdBy: text("createdBy"),
    createdAt: text("createdAt"),
    authors: authors.length ? authors : undefined,
    published: text("published"),
    source: link || pdfSha256 || converter ? { link, pdfSha256, converter } : undefined,
  };
}

export type Heading = { level: 1 | 2 | 3; text: string };

/**
 * The `h1` to `h3` headings in document order, the same order the frame's `goTo` counts. Scripts, styles
 * and comments are dropped first, so a heading inside a string never counts.
 */
export function readOutline(html: string): Heading[] {
  const body = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|template)\b[\s\S]*?<\/\1>/gi, "");
  return [...body.matchAll(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/gi)]
    .map((match) => ({
      level: Number(match[1]) as Heading["level"],
      text: decodeEntities(
        (match[2] ?? "")
          .replace(/<[^>]*>/g, "")
          .replace(/\s+/g, " ")
          .trim(),
      ),
    }))
    .filter((heading) => heading.text);
}
