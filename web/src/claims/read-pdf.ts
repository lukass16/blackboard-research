/** A PDF's title, page count and numbered sentences, read in the browser. The bytes never leave it. */

import * as pdfjs from "pdfjs-dist";
import PdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?worker&inline";
import type { TextItem } from "../demo/anchors";
import { numberSentences, type Sentence } from "./sentences";

export type PdfRead = { title?: string; pages: number; sentences: Sentence[] };

export async function readPdf(bytes: Uint8Array): Promise<PdfRead> {
  const worker = pdfjs.PDFWorker.create({ port: new PdfWorker() });
  const task = pdfjs.getDocument({ data: bytes.slice(), worker });
  try {
    const doc = await task.promise;
    const pages: TextItem[][] = [];
    for (let number = 1; number <= doc.numPages; number++) {
      const content = await (await doc.getPage(number)).getTextContent();
      pages.push(content.items.flatMap((item) => ("str" in item ? [item] : [])));
    }
    const info = (await doc.getMetadata().catch(() => undefined))?.info as { Title?: unknown } | undefined;
    const title = typeof info?.Title === "string" && info.Title.trim() ? info.Title.trim() : undefined;
    return { title, pages: doc.numPages, sentences: numberSentences(pages) };
  } finally {
    await task.destroy();
    await worker.destroy();
  }
}
