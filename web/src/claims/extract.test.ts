import assert from "node:assert/strict";
import { test } from "node:test";
import { claimsFrom, paperMessages, parseJson, sentSentences, withChecks } from "./extract";
import { claimTone } from "./paper";
import { pageSentences } from "./sentences";

const SENTENCES = [
  { n: 1, page: 1, text: "We propose the Transformer, a model based solely on attention mechanisms." },
  { n: 2, page: 1, text: "Our model achieves 28.4 BLEU on the WMT 2014 English-to-German translation task." },
  { n: 3, page: 2, text: "We evaluate only on newstest2014, which was also used to pick the checkpoint." },
];

test("the paper goes as numbered sentences, in messages the backend accepts", () => {
  const many = Array.from({ length: 400 }, (_, index) => ({
    n: index + 1,
    page: 1 + Math.floor(index / 40),
    text: `Sentence ${index + 1} says something long enough to count as a sentence of the paper.`,
  }));
  const messages = paperMessages(many);
  assert.ok(messages.length > 1 && messages.length < 19);
  for (const message of messages) {
    assert.equal(message.role, "user");
    assert.ok(message.content.length <= 4000);
  }
  assert.match(messages[0].content, /^Paper, part 1 of \d+/);
  assert.match(messages[0].content, /\[1\] Sentence 1 says/);
  const sent = sentSentences(many);
  assert.ok(sent.length < many.length);
  assert.ok(messages.at(-1)?.content.includes(`[${sent.at(-1)?.n}]`));
});

test("a reply in a code fence still parses, and prose with no object does not", () => {
  assert.deepEqual(parseJson('```json\n{"claims":[]}\n```'), { claims: [] });
  assert.equal(parseJson("No claims here."), undefined);
  assert.equal(parseJson("{broken"), undefined);
});

test("claims land on the sentence they cite, and a claim on a missing sentence is dropped", () => {
  const read = claimsFrom(
    {
      title: "Attention Is All You Need",
      claims: [
        { text: "Attention alone is enough for translation.", sentence: 1 },
        { text: "A claim on nothing.", sentence: 99 },
        { text: "It reaches 28.4 BLEU.", sentence: "[2]" },
      ],
      links: [
        { from: "c3", to: "c1", kind: "supports" },
        { from: "c2", to: "c1", kind: "support" },
        ["c1", "c3", "depends on"],
        { from: "c1", to: "c1", kind: "support" },
      ],
    },
    SENTENCES,
  );
  assert.equal(read.title, "Attention Is All You Need");
  assert.deepEqual(
    read.claims.map((claim) => [claim.id, claim.excerpt, claim.page, claim.locator]),
    [
      ["c1", SENTENCES[0].text, 1, "p. 1"],
      ["c2", SENTENCES[1].text, 1, "p. 1"],
    ],
  );
  // The model's c3 is this list's c2. A link to a dropped claim, or to itself, is gone.
  assert.deepEqual(read.links, [
    { from: "c2", to: "c1", kind: "support" },
    { from: "c1", to: "c2", kind: "depend" },
  ]);
  assert.deepEqual(claimsFrom(undefined, SENTENCES), { title: undefined, claims: [], links: [] });
});

test("checks read objects, tuples, and bare statuses, and a fail without its sentence is partial", () => {
  const { claims } = claimsFrom(
    {
      claims: [
        { text: "Attention alone is enough.", sentence: 1 },
        { text: "It reaches 28.4 BLEU.", sentence: 2 },
      ],
    },
    SENTENCES,
  );
  const checked = withChecks(
    claims,
    {
      reply: "The architecture holds. The score was tuned on its own test set.",
      checks: {
        c1: {
          reproducibility: "pass",
          data: ["partial", "One language pair.", 2],
          metric: { status: "Not_Reported" },
        },
        c2: {
          leakage: { status: "fail", note: "Checkpoint picked on the test set.", sentence: 3 },
          metric: { status: "fail", note: "BLEU alone." },
        },
      },
    },
    SENTENCES,
  );
  const [first, second] = checked.claims;
  assert.equal(checked.reply, "The architecture holds. The score was tuned on its own test set.");
  assert.deepEqual(
    first.checks.map((check) => check.status),
    ["pass", "partial", "not reported", "not reported"],
  );
  assert.equal(first.checks[1].evidence, SENTENCES[1].text);
  assert.equal(second.checks.find((check) => check.id === "leakage")?.status, "fail");
  assert.equal(second.checks.find((check) => check.id === "metric")?.status, "partial");
  assert.equal(claimTone(first), "partial");
  assert.equal(claimTone(second), "fail");
});

test("a page splits into sentences in the highlighter's own normalization", () => {
  const items = [
    { str: "We introduce the Trans-", hasEOL: true, transform: [1, 0, 0, 1, 0, 0], width: 10 },
    { str: "former, a new model. 3", hasEOL: true, transform: [1, 0, 0, 1, 0, 0], width: 10 },
    {
      str: "It reaches 28.4 BLEU on WMT 2014 English-to-German. Fig. 1",
      transform: [1, 0, 0, 1, 0, 0],
      width: 10,
    },
  ];
  assert.deepEqual(pageSentences(items), [
    "We introduce the Transformer, a new model.",
    "It reaches 28.4 BLEU on WMT 2014 English-to-German.",
  ]);
});
