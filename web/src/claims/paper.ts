/**
 * The paper as an artefact. Each claim is a highlight on the passage it came from,
 * so a later chat can cite the mark by reading the file.
 */

import { type Annotation, annotateHtml, readAnnotations } from "@lilac/artefact-viewer";
import { type Claim, VERDICT_LABEL } from "./model";

const esc = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char] ?? char,
  );

/** What the chat inserts when someone cites a claim. The excerpt is the paper's words. */
export function citeClaim(claim: Claim): string {
  return `${claim.text} (${claim.locator}) "${claim.excerpt}"`;
}

/** A struck reading stays in the comment. The letters are crossed, and the highlight is not removed. */
const strike = (text: string) => [...text].map((char) => (char === " " ? char : `${char}\u0336`)).join("");

/** The demo's tones, so a claim has the same color on the workspace's paper as on the demo's PDF. */
export const TONE_COLOR = { claim: "#ffd60a", partial: "#ff9f1c", fail: "#ff4b4b" } as const;

/** A claim's tone: the lab's "don't" or any failed check is a fail, any partial check is partial. */
export function claimTone(claim: Claim): keyof typeof TONE_COLOR {
  const live = claim.checks.filter((check) => !check.struck);
  if (claim.lab?.verdict === "don't" || live.some((check) => check.status === "fail")) return "fail";
  if (claim.lab?.verdict === "caution" || live.some((check) => check.status === "partial")) return "partial";
  return "claim";
}

/** The highlight stored in the file. The comment is the claim, short enough to read back. */
export function highlightFor(claim: Claim, paper: string): Annotation | undefined {
  const quote = claim.excerpt.trim();
  if (!quote) return undefined;
  const at = paper.indexOf(quote);
  const prefix = at > 0 ? paper.slice(Math.max(0, at - 48), at) : "";
  const suffix = at >= 0 ? paper.slice(at + quote.length, at + quote.length + 48) : "";
  const notes = claim.checks
    .filter((check) => check.note && (check.status !== "not reported" || check.struck))
    .map((check) => (check.struck ? strike(check.note) : check.note));
  const comment = [
    claim.text,
    ...notes,
    claim.lab?.verdict ? VERDICT_LABEL[claim.lab.verdict] : "",
    claim.lab?.note,
    claim.aside,
  ]
    .filter(Boolean)
    .join(" · ")
    .slice(0, 500);
  return {
    id: claim.id,
    at: "2023-11-29T00:00:00.000Z",
    by: "blackboard",
    kind: "highlight",
    quote,
    prefix,
    suffix,
    comment,
    color: TONE_COLOR[claimTone(claim)],
  };
}

/** How one claim bears on another, in the demo graph's four kinds of line. */
export type ClaimLink = { from: string; to: string; kind: "support" | "conflict" | "qualify" | "depend" };

/** What a paper read from a PDF adds: where the PDF is, its page count, and how its claims connect. */
export type PdfPaper = { pdf?: string; pages?: number; links?: ClaimLink[] };

/** The paper the file reader reopens: the words, the claims, and which highlight is open. */
export type StoredPaper = PdfPaper & {
  title: string;
  paragraphs: string[];
  claims: Claim[];
  selected?: string;
};

const CLAIMS_BLOCK = /<script\b[^>]*\bid=["']blackboard-claims["'][^>]*>([\s\S]*?)<\/script>/i;

/** One HTML file: the paragraphs, then the claims as highlights on those words. */
export function paperHtml(
  title: string,
  paragraphs: string[],
  claims: Claim[],
  selected?: string,
  pdf: PdfPaper = {},
): string {
  const stored: StoredPaper = { ...pdf, title, paragraphs, claims, ...(selected ? { selected } : {}) };
  // `<` would close the script. The JSON escape keeps the block a data island, not markup.
  const json = JSON.stringify(stored).replace(/</g, "\\u003c");
  const body = paragraphs.map((paragraph) => `<p>${esc(paragraph)}</p>`).join("\n");
  let html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><script type="application/json" id="blackboard-claims">${json}</script></head><body><h1>${esc(title)}</h1>\n${body}</body></html>`;
  const paper = paragraphs.join("\n");
  for (const claim of claims) {
    const mark = highlightFor(claim, paper);
    if (mark) html = annotateHtml(html, { type: "add", annotation: mark });
  }
  return html;
}

/** The paper written into the file, if this HTML is one. A plain artefact is not. */
export function readPaper(html: string): StoredPaper | undefined {
  const raw = CLAIMS_BLOCK.exec(html)?.[1];
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as StoredPaper;
    if (!parsed || typeof parsed.title !== "string" || !Array.isArray(parsed.paragraphs)) return undefined;
    if (!Array.isArray(parsed.claims)) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

/** The PDF fields of a stored paper, to write back unchanged. */
export const pdfOf = (paper: StoredPaper): PdfPaper =>
  paper.pdf ? { pdf: paper.pdf, pages: paper.pages, links: paper.links } : {};

/** Marks a later reader can cite. Same ids as the claims. */
export function marksIn(html: string) {
  return readAnnotations(html).flatMap((mark) => (mark.kind === "highlight" ? [mark] : []));
}
