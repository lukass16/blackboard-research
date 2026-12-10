/** One small paper and the two backend replies that read it, for the paper-run and pages-core tests. */

import type { PdfRead } from "../claims/read-pdf";

export const READ: PdfRead = {
  title: "Attention Is All You Need",
  pages: 2,
  sentences: [
    { n: 1, page: 1, text: "We propose the Transformer, a model based solely on attention mechanisms." },
    {
      n: 2,
      page: 1,
      text: "Our model achieves 28.4 BLEU on the WMT 2014 English-to-German translation task.",
    },
    { n: 3, page: 2, text: "We evaluate only on newstest2014, which was also used to pick the checkpoint." },
  ],
};

export const CLAIMS_REPLY = JSON.stringify({
  title: "Attention Is All You Need",
  claims: [
    { text: "Attention alone is enough for translation.", sentence: 1 },
    { text: "It reaches 28.4 BLEU.", sentence: 2 },
  ],
  links: [{ from: "c2", to: "c1", kind: "support" }],
});

export const CHECKS_REPLY = JSON.stringify({
  reply: "The architecture holds. The score was tuned on its test set.",
  checks: {
    c1: { reproducibility: { status: "pass", note: "Code is linked." } },
    c2: { leakage: { status: "fail", note: "Checkpoint picked on the test set.", sentence: 3 } },
  },
});
