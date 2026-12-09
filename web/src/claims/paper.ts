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

/** The highlight stored in the file. The comment is the claim, short enough to read back. */
export function highlightFor(claim: Claim, paper: string): Annotation | undefined {
  const quote = claim.excerpt.trim();
  if (!quote) return undefined;
  const at = paper.indexOf(quote);
  const prefix = at > 0 ? paper.slice(Math.max(0, at - 48), at) : "";
  const suffix = at >= 0 ? paper.slice(at + quote.length, at + quote.length + 48) : "";
  const loud = claim.checks.find((check) => check.status === "fail" && !check.struck);
  const comment = [
    claim.text,
    loud?.note,
    claim.lab?.verdict ? VERDICT_LABEL[claim.lab.verdict] : "",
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
  };
}

/** One HTML file: the paragraphs, then the claims as highlights. */
export function paperHtml(title: string, paragraphs: string[], claims: Claim[]): string {
  const body = paragraphs.map((paragraph) => `<p>${esc(paragraph)}</p>`).join("\n");
  let html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title></head><body><h1>${esc(title)}</h1>\n${body}</body></html>`;
  const paper = paragraphs.join("\n");
  for (const claim of claims) {
    const mark = highlightFor(claim, paper);
    if (mark) html = annotateHtml(html, { type: "add", annotation: mark });
  }
  return html;
}

/** Marks a later reader can cite. Same ids as the claim cards. */
export function marksIn(html: string) {
  return readAnnotations(html).flatMap((mark) => (mark.kind === "highlight" ? [mark] : []));
}
