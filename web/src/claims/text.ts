/**
 * Turn a link or a file's words into paragraphs, then into claims whose excerpts
 * are copied from those paragraphs. Invented excerpts are dropped.
 */

import { type Claim, claimFromHighlight, scoreClaim, shorten } from "./model";

export type Paragraph = { text: string; page?: number };

export type PaperText = {
  title: string;
  source: string;
  paragraphs: Paragraph[];
};

const norm = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

/** arXiv id from an abs, pdf, or html link. Version suffixes are ignored. */
export function arxivId(value: string): string | undefined {
  const match = value
    .trim()
    .match(/(?:arxiv\.org\/(?:abs|pdf|html)\/|arxiv:)(\d{4}\.\d{4,5}|[a-z-]+\/\d{7})(?:v\d+)?/i);
  return match?.[1];
}

/** DOI, including one written as a doi.org link. */
export function doiOf(value: string): string | undefined {
  const match = value.trim().match(/10\.\d{4,9}\/[^\s?#]+/i);
  return match?.[0].replace(/[.)]+$/, "");
}

/** Sentences grouped so a card can point at one paragraph. */
export function paragraphsFromText(text: string, page?: number): Paragraph[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const sentences = clean.split(/(?<=[.?!])\s+(?=[A-Z])/);
  const groups: string[] = [];
  let buf: string[] = [];
  for (const sentence of sentences) {
    buf.push(sentence);
    if (buf.join(" ").length > 280) {
      groups.push(buf.join(" "));
      buf = [];
    }
  }
  if (buf.length) groups.push(buf.join(" "));
  return groups
    .filter((group) => group.length > 40)
    .slice(0, 12)
    .map((group) => ({ text: group, page }));
}

/** A short abstract is still one paragraph. The length floor only drops headings inside a longer text. */
function paragraphsOrWhole(text: string): Paragraph[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const paragraphs = paragraphsFromText(trimmed);
  return paragraphs.length ? paragraphs : [{ text: trimmed }];
}

/** HTML or a pasted page: keep the paragraph breaks, drop the tags. */
export function paragraphsFromHtml(html: string): Paragraph[] {
  const blocks = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .split(/<\/p>|<\/h[1-3]>|<br\s*\/?>/i)
    .map((block) =>
      block
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((block) => block.length > 40);
  if (blocks.length) return blocks.slice(0, 12).map((text) => ({ text }));
  return paragraphsFromText(html.replace(/<[^>]+>/g, " "));
}

export function paperFromCrossref(payload: unknown, source: string): PaperText | undefined {
  const message = (payload as { message?: { title?: string[]; abstract?: string } })?.message;
  if (!message?.abstract) return undefined;
  const text = message.abstract.replace(/<[^>]+>/g, " ");
  const title = message.title?.[0]?.trim() || "Paper";
  const paragraphs = paragraphsOrWhole(text);
  if (!paragraphs.length) return undefined;
  return { title, source, paragraphs };
}

/** The atom feed's paper title, skipping the feed title "ArXiv Query". */
export function paperFromAtom(xml: string, source: string): PaperText | undefined {
  const titles = [...xml.matchAll(/<title>([^<]*)<\/title>/g)].map((match) =>
    match[1].replace(/\s+/g, " ").trim(),
  );
  const title = titles.find((item) => item && item !== "ArXiv Query");
  const summary = xml
    .match(/<summary>([\s\S]*?)<\/summary>/)?.[1]
    ?.replace(/\s+/g, " ")
    .trim();
  if (!title || !summary) return undefined;
  return { title, source, paragraphs: paragraphsOrWhole(summary) };
}

/** What we ask the model. The reply has to copy a paragraph. The prompt stays under the chat limit. */
export function claimMessage(paragraphs: Paragraph[]): string {
  const body = paragraphs
    .slice(0, 8)
    .map((paragraph, index) => `[${index + 1}] ${paragraph.text}`)
    .join("\n\n")
    .slice(0, 2800);
  return `Cut at most 4 main claims. Each claim is one short sentence. Copy the excerpt unchanged from one paragraph.\n\n${body}\n\nOne claim per line:\nclaim | paragraph number | excerpt`;
}

/** Keep a line only when its excerpt is actually in that paragraph. */
export function parseClaimLines(
  reply: string,
  paragraphs: Paragraph[],
): { text: string; excerpt: string; locator: string; page?: number }[] {
  const found = [];
  for (const line of reply.split("\n")) {
    const parts = line.split("|").map((part) => part.trim());
    if (parts.length < 3) continue;
    const [raw, id, excerpt] = parts;
    const index = Number(id) - 1;
    const paragraph = paragraphs[index];
    const needle = norm(excerpt).slice(0, 40);
    if (!paragraph || needle.length < 12 || !norm(paragraph.text).includes(needle)) continue;
    const text = shorten(raw.replace(/^claim\s*/i, ""));
    if (!text) continue;
    found.push({
      text,
      excerpt: excerpt.trim(),
      locator: paragraph.page ? `p. ${paragraph.page}` : `¶${index + 1}`,
      page: paragraph.page,
    });
  }
  return found.slice(0, 4);
}

/** No model: the first long paragraphs, scored by the same rules. */
export function cutLocally(paragraphs: Paragraph[], paper: string): Claim[] {
  return paragraphs.slice(0, 3).map((paragraph, index) => {
    const sentence = paragraph.text.split(/(?<=[.?!])\s/)[0] ?? paragraph.text;
    return claimFromHighlight(
      `c${index + 1}`,
      sentence.length > 40 ? sentence : paragraph.text,
      paper,
      paragraph.page,
    );
  });
}

export function claimsFromReply(reply: string, paragraphs: Paragraph[], paper: string): Claim[] {
  const parsed = parseClaimLines(reply, paragraphs);
  if (!parsed.length) return cutLocally(paragraphs, paper);
  return parsed.map((item, index) => ({
    id: `c${index + 1}`,
    ...item,
    ...scoreClaim(item, paper),
  }));
}

export async function paperFromLink(link: string, fetchImpl: typeof fetch = fetch): Promise<PaperText> {
  const doi = doiOf(link);
  if (doi) {
    const response = await fetchImpl(`https://api.crossref.org/works/${encodeURIComponent(doi)}`);
    if (!response.ok) throw new Error("That DOI did not answer. Drop the PDF.");
    const paper = paperFromCrossref(await response.json(), link.trim());
    if (!paper) throw new Error("That DOI has no abstract. Drop the PDF.");
    return paper;
  }
  const id = arxivId(link);
  if (id) {
    const response = await fetchImpl(`/paper?id=${encodeURIComponent(id)}`);
    if (!response.ok) throw new Error("That arXiv link did not answer. Drop the PDF.");
    const body = (await response.json()) as { title?: string; summary?: string; xml?: string };
    const paper = body.xml
      ? paperFromAtom(body.xml, link.trim())
      : body.summary
        ? { title: body.title || "Paper", source: link.trim(), paragraphs: paragraphsOrWhole(body.summary) }
        : undefined;
    if (!paper?.paragraphs.length) throw new Error("That arXiv link has no abstract. Drop the PDF.");
    return paper;
  }
  throw new Error("Drop a PDF or HTML file, or paste an arXiv link or a DOI.");
}
