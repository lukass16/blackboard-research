import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatMessage } from "../claims/extract";
import { applyLab } from "../claims/model";
import { paperHtml, pdfOf, readPaper } from "../claims/paper";
import { CHECKS_REPLY, CLAIMS_REPLY, READ } from "./paper.test-helper";
import { runPaper } from "./paper-run";

test("a paper opens first, then each claim lights its sentence, then the checks colour them", async () => {
  const asked: ChatMessage[][] = [];
  const steps: string[] = [];
  const writes: string[] = [];
  let file: string | undefined;
  const result = await runPaper(
    { name: "attention.pdf", pdf: "papers/attention.pdf", read: READ, question: "Is it sound?" },
    {
      ask: async (messages) => {
        asked.push(messages);
        return asked.length === 1 ? CLAIMS_REPLY : `\`\`\`json\n${CHECKS_REPLY}\n\`\`\``;
      },
      step: (line) => steps.push(line),
      current: () => file,
      write: (html) => {
        writes.push(html);
        file = html;
        // The person accepts C1 as soon as it is on the page.
        const paper = readPaper(html);
        const first = paper?.claims[0];
        if (paper && first && !first.lab && paper.claims.length === 1)
          file = paperHtml(
            paper.title,
            paper.paragraphs,
            [applyLab(first, "accept", "")],
            paper.selected,
            pdfOf(paper),
          );
      },
      wait: async () => {},
      beat: 0,
    },
  );
  const papers = writes.map((html) => readPaper(html));
  assert.equal(papers[0]?.pdf, "papers/attention.pdf");
  assert.equal(papers[0]?.pages, 2);
  assert.equal(papers[0]?.claims.length, 0);
  assert.deepEqual(
    papers.map((paper) => [paper?.claims.length, paper?.selected]),
    [
      [0, undefined],
      [1, "c1"],
      [2, "c2"],
      [2, "c1"],
      [2, "c2"],
    ],
  );
  const last = papers.at(-1);
  assert.deepEqual(last?.links, [{ from: "c2", to: "c1", kind: "support" }]);
  assert.equal(last?.claims[0]?.lab?.action, "accept");
  assert.equal(last?.claims[1]?.checks.find((check) => check.id === "leakage")?.status, "fail");
  assert.deepEqual(steps, [
    "Opened attention.pdf · 2 pages",
    "Cutting claims from 3 sentences",
    "C1 · Attention alone is enough for translation.",
    "C2 · It reaches 28.4 BLEU.",
    "Checking each claim",
    "C1 holds",
    "C2 fails on leakage",
  ]);
  assert.equal(asked.length, 2);
  assert.match(asked[0].at(-1)?.content ?? "", /3 to 5 main claims[\s\S]*Is it sound\?/);
  assert.match(asked[1].at(-1)?.content ?? "", /c2: It reaches 28\.4 BLEU\./);
  assert.match(asked[0][0].content, /\[1\] We propose the Transformer/);
  assert.equal(
    result.reply,
    "2 claims in Attention Is All You Need. The architecture holds. The score was tuned on its test set.",
  );
});

test("a paper with no text, or no claims the model can place, stops with a reason", async () => {
  const deps = {
    ask: async () => JSON.stringify({ claims: [{ text: "Nowhere.", sentence: 40 }] }),
    step: () => {},
    current: () => undefined,
    write: () => {},
    wait: async () => {},
    beat: 0,
  };
  await assert.rejects(
    () => runPaper({ name: "scan.pdf", pdf: "papers/scan.pdf", read: { pages: 3, sentences: [] } }, deps),
    /OCR/,
  );
  await assert.rejects(() => runPaper({ name: "a.pdf", pdf: "papers/a.pdf", read: READ }, deps), /no claims/);
});

test("the claims stand when the checks fail", async () => {
  let calls = 0;
  const result = await runPaper(
    { name: "a.pdf", pdf: "papers/a.pdf", read: READ },
    {
      ask: async () => {
        calls += 1;
        if (calls === 1) return CLAIMS_REPLY;
        throw new Error("Blackboard could not reply");
      },
      step: () => {},
      current: () => undefined,
      write: () => {},
      wait: async () => {},
      beat: 0,
    },
  );
  assert.equal(result.claims.length, 2);
  assert.match(result.reply, /checks did not come back/);
});
