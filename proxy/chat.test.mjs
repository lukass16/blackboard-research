import assert from "node:assert/strict";
import { test } from "node:test";
import {
  arxivAbstract,
  complete,
  MODEL,
  messagesFrom,
  OPENCODE_MODEL,
  redactSecrets,
  taskFrom,
} from "./chat.mjs";

const KEY = "sk-or-test-key";

test("messages keep role and text, and drop a pasted key", () => {
  assert.deepEqual(
    messagesFrom({
      messages: [{ role: "user", content: `hello ${KEY}`, apiKey: KEY }],
      key: KEY,
    }),
    [{ role: "user", content: "hello [redacted]" }],
  );
});

test("the completion is the OpenCode OpenRouter request for the cheap Qwen model", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init };
    return new Response(JSON.stringify({ choices: [{ message: { content: `ok ${KEY}` } }] }), {
      status: 200,
    });
  };
  const text = await complete({
    messages: [{ role: "user", content: "hi" }],
    key: KEY,
    fetch: fetchImpl,
    base: "https://openrouter.test/api/v1",
  });
  assert.equal(text, "ok [redacted]");
  assert.equal(seen.url, "https://openrouter.test/api/v1/chat/completions");
  assert.equal(seen.init.headers.authorization, `Bearer ${KEY}`);
  assert.equal(seen.init.headers["x-title"], "opencode");
  const body = JSON.parse(seen.init.body);
  assert.equal(body.model, MODEL);
  assert.equal(OPENCODE_MODEL, `openrouter/${MODEL}`);
  assert.equal(JSON.stringify(body).includes(KEY), false);
  assert.match(body.messages[0].content, /Blackboard/);
  assert.equal(body.messages[0].content.includes("OpenCode"), false);
  assert.equal(body.messages[0].content.includes("artefacts skill"), false);
  assert.equal(body.messages[0].content.includes("blackboard-thread"), false);
  assert.equal(body.messages[0].content.includes("blackboard-graph"), false);
  assert.equal(body.max_tokens, 4000);
});

test("the preview prompt includes the artefacts skill and room for an HTML file", async () => {
  let seen;
  const fetchImpl = async (_url, init) => {
    seen = init;
    return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 });
  };
  await complete({
    messages: [{ role: "user", content: "a page" }],
    key: KEY,
    artefacts: true,
    fetch: fetchImpl,
    base: "https://openrouter.test/api/v1",
  });
  const body = JSON.parse(seen.body);
  assert.equal(body.max_tokens, 8000);
  assert.match(body.messages[0].content, /blackboard-file/);
  assert.match(body.messages[0].content, /blackboard-thread/);
  assert.match(body.messages[0].content, /blackboard-graph/);
  assert.match(body.messages[0].content, /never an HTML page/);
  assert.match(body.messages[0].content, /self-contained/);
  assert.equal(body.messages[0].content.includes(KEY), false);
});

test("a missing key is refused before any request", async () => {
  await assert.rejects(
    () => complete({ messages: [{ role: "user", content: "hi" }], key: "" }),
    /not configured/,
  );
});

test("redactSecrets hides the key shape", () => {
  assert.equal(redactSecrets(`prefix ${KEY} suffix`), "prefix [redacted] suffix");
});

test("an arXiv abstract keeps the paper title and drops the feed title", () => {
  const paper = arxivAbstract(
    "<feed><title>ArXiv Query</title><entry><title>Attention</title><summary>We propose a new network.</summary></entry></feed>",
  );
  assert.deepEqual(paper, { title: "Attention", summary: "We propose a new network." });
  assert.equal(arxivAbstract("<feed></feed>"), undefined);
});

test("a paper read asks for JSON claims with room to think, and nothing else is a task", async () => {
  let seen;
  const fetchImpl = async (_url, init) => {
    seen = init;
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"claims":[]}' } }] }), {
      status: 200,
    });
  };
  const task = taskFrom({ task: "claims", messages: [] });
  await complete({
    messages: [{ role: "user", content: "[1] We propose a model." }],
    key: KEY,
    artefacts: true,
    task,
    fetch: fetchImpl,
    base: "https://openrouter.test/api/v1",
  });
  const body = JSON.parse(seen.body);
  assert.equal(body.max_tokens, 6000);
  assert.match(body.messages[0].content, /JSON only/);
  assert.equal(body.messages[0].content.includes("blackboard-file"), false);
  assert.equal(taskFrom({ task: "shell" }), undefined);
  assert.equal(taskFrom(undefined), undefined);
});
