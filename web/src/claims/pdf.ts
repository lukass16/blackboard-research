/**
 * Words out of a PDF, one paragraph per stretch of text, tagged with its page
 * so a claim can scroll the file reader to that page.
 */

import * as pdfjs from "pdfjs-dist";
import PdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?worker&inline";
import { type Paragraph, paragraphsFromText } from "./text";

export async function paragraphsFromPdf(bytes: Uint8Array): Promise<Paragraph[]> {
  const worker = pdfjs.PDFWorker.create({ port: new PdfWorker() });
  const task = pdfjs.getDocument({ data: bytes.slice(), worker });
  const doc = await task.promise;
  const paragraphs: Paragraph[] = [];
  for (let number = 1; number <= doc.numPages && paragraphs.length < 12; number++) {
    const page = await doc.getPage(number);
    const content = await page.getTextContent();
    const text = content.items.map((item) => ("str" in item ? item.str : "")).join(" ");
    paragraphs.push(...paragraphsFromText(text, number));
  }
  await task.destroy();
  await worker.destroy();
  return paragraphs.slice(0, 12);
}
