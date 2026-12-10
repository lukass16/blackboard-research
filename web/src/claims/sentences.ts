/**
 * A PDF's words as numbered sentences, each on its page. The page text is normalized the way the highlights
 * find passages (`normalizePage`), so a sentence the model cites by number can always be found and lit.
 */

import { normalizePage, type TextItem } from "../demo/anchors";

export type Sentence = { n: number; page: number; text: string };

/** Shorter fragments are headers, page numbers and figure labels. Longer ones are tables run together. */
const MIN = 30;
const MAX = 700;

/** One page's sentences. A break needs an end mark, then a capital, a digit, or a bracket. */
export function pageSentences(items: TextItem[]): string[] {
  const { text } = normalizePage(items);
  return (
    text
      .split(/(?<=[.!?])\s+(?=[A-Z0-9(["“])/)
      // A page or footnote number left in front of the next sentence. Still a substring, so it is still found.
      .map((part) => part.trim().replace(/^\d{1,3}\s+(?=[A-Z])/, ""))
      .filter((part) => part.length >= MIN && part.length <= MAX && /[a-z]{3}/.test(part))
  );
}

/** Number every page's sentences in reading order, from 1. */
export function numberSentences(pages: TextItem[][]): Sentence[] {
  const sentences: Sentence[] = [];
  pages.forEach((items, index) => {
    for (const text of pageSentences(items))
      sentences.push({ n: sentences.length + 1, page: index + 1, text });
  });
  return sentences;
}
