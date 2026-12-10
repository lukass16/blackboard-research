import assert from "node:assert/strict";
import { test } from "node:test";
import { foldThreads } from "@lilac/core/channel-threads";
import { readPaper } from "../claims/paper";
import { SEED_DRAFT, SEED_REPLY } from "../claims/seed";
import { createPagesCore, isPagesChat, isPublicHostname, openingDraft } from "./pages-core";
import { CHECKS_REPLY, CLAIMS_REPLY, READ } from "./paper.test-helper";

test("the public site is the pages host, not a shell, a hosted env, or a machine with no proxy URL", () => {
  assert.equal(isPublicHostname("blackboard-research.com"), true);
  assert.equal(isPublicHostname("d111111abcdef8.cloudfront.net"), true);
  assert.equal(isPublicHostname("localhost"), false);
  assert.equal(isPagesChat("blackboard-research.com", false, false), true);
  assert.equal(isPagesChat("blackboard-research.com", true, false), false);
  assert.equal(isPagesChat("blackboard-research.com", false, true), false);
  assert.equal(openingDraft("d111111abcdef8.cloudfront.net", false, false), SEED_DRAFT);
  assert.equal(openingDraft("localhost", false, false), "");
});

test("a send shows the user's line before the reply, and posts no key", async () => {
  let body = "";
  let release: (response: Response) => void = () => {};
  const gate = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const core = createPagesCore({
    url: "https://chat.example/proxy",
    fetch: async (_url, init) => {
      body = String(init?.body);
      return gate;
    },
  });
  const roster = await core.call("agents/roster");
  assert.equal(roster.length, 1);
  assert.equal(roster[0]?.harness, "opencode");
  assert.equal(roster[0]?.name, "Blackboard");
  assert.equal(roster[0]?.role, "Blackboard");
  const seen: string[] = [];
  core.on("trace/event", (event) => seen.push(event.kind));
  const sending = core.call("channel/send", { text: "hello" });
  const shown = await core.call("channel/history");
  assert.deepEqual(seen, ["prompt"]);
  assert.deepEqual(
    shown.map((message) => message.text),
    ["hello"],
  );
  assert.equal(shown[0]?.from, "user");
  release(new Response(JSON.stringify({ text: "hello back" }), { status: 200 }));
  const sent = await sending;
  assert.equal(sent.files.length, 0);
  assert.deepEqual(seen, ["prompt", "stop"]);
  assert.equal(body.includes("sk-or-"), false);
  assert.equal(body.includes("authorization"), false);
  assert.match(body, /"role":"user"/);
  const history = await core.call("channel/history");
  assert.deepEqual(
    history.map((message) => [message.from, message.text]),
    [
      ["user", "hello"],
      ["Blackboard", "hello back"],
    ],
  );
  await assert.rejects(() => core.call("keys/set", { provider: "openrouter", key: "sk-or-test" }), /server/);
});

test("the seeded link plays the recording, shows thinking first, and opens the paper", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let called = false;
  const core = createPagesCore({
    url: "https://chat.example/proxy",
    reduceMotion: false,
    wait: (ms) => (ms > 0 ? gate : Promise.resolve()),
    fetch: async () => {
      called = true;
      return new Response(JSON.stringify({ text: "no" }), { status: 200 });
    },
  });
  const seen: string[] = [];
  core.on("trace/event", (event) => seen.push(event.kind));
  const sending = core.call("channel/send", { text: SEED_DRAFT });
  const shown = await core.call("channel/history");
  assert.equal(shown[0]?.from, "user");
  assert.equal(shown[0]?.text, SEED_DRAFT);
  assert.equal(seen[0], "prompt");
  assert.equal(seen.includes("stop"), false);
  assert.equal(called, false);
  release();
  const sent = await sending;
  assert.deepEqual(sent.files, ["artefacts/a-lab.html"]);
  assert.equal(seen.at(-1), "stop");
  const history = await core.call("channel/history");
  assert.equal(history[0]?.text, SEED_DRAFT);
  assert.deepEqual(
    history.filter((message) => message.from === "Blackboard").map((message) => message.text),
    [SEED_REPLY],
  );
  assert.equal(seen.filter((kind) => kind === "update").length > 1, true);
  const paper = await core.call("artefacts/read", { path: "artefacts/a-lab.html" });
  assert.match(paper.html, /synthesized 36 of 57/);
  assert.match(paper.html, /kind":\s*"highlight"/);
});

test("an artefact in the reply is saved and the chat keeps its path", async () => {
  const html = "<!doctype html><html><head><title>Envelope</title></head><body><p>Fit.</p></body></html>";
  const core = createPagesCore({
    url: "https://chat.example/proxy",
    fetch: async () =>
      new Response(
        JSON.stringify({
          text: `The fit is ready.\n\n<blackboard-file path="artefacts/envelope-fit.html">\n${html}\n</blackboard-file>`,
        }),
        { status: 200 },
      ),
  });
  await core.call("channel/send", { text: "make a page" });
  const history = await core.call("channel/history");
  assert.match(history[1]?.text ?? "", /artefacts\/envelope-fit\.html/);
  assert.equal((history[1]?.text ?? "").includes("<!doctype"), false);
  const listed = await core.call("artefacts/list");
  assert.equal(listed[0]?.path, "artefacts/envelope-fit.html");
  assert.equal(listed[0]?.title, "Envelope");
  const read = await core.call("artefacts/read", { path: "artefacts/envelope-fit.html" });
  assert.equal(read.html, html);
  const file = await core.call("files/read", { path: "artefacts/envelope-fit.html" });
  assert.equal(file.size > 0, true);
  assert.equal(typeof file.base64, "string");
});

const reply = (text: string) => new Response(JSON.stringify({ text }), { status: 200 });

test("a thread tag opens and closes a thread the Threads pane can list", async () => {
  const core = createPagesCore({
    url: "https://chat.example/proxy",
    fetch: async () =>
      reply(`Side task.
<blackboard-thread topic="Envelope fit">Check the residual.</blackboard-thread>
<blackboard-thread id="envelope" status="closed">The fit holds.</blackboard-thread>`),
  });
  await core.call("channel/send", { text: "make a thread" });
  const history = await core.call("channel/history");
  const threads = foldThreads(history);
  assert.equal(threads.length, 1);
  assert.equal(threads[0]?.id, "envelope");
  assert.equal(threads[0]?.topic, "Envelope fit");
  assert.equal(threads[0]?.status, "closed");
  assert.equal(threads[0]?.summary, "The fit holds.");
  assert.equal(threads[0]?.opening, "Check the residual.");
  assert.equal(
    history.some((message) => message.text.includes("<blackboard")),
    false,
  );
  assert.match(
    history.find((message) => message.from === "Blackboard" && !message.thread)?.text ?? "",
    /Side task/,
  );
});

test("a graph tag is listed and readable, and a new graph leaves the empty gallery", async () => {
  const core = createPagesCore({
    url: "https://chat.example/proxy",
    fetch: async () =>
      reply(`<blackboard-graph name="reading" about="Papers on the fit">
Envelope | https://example.com/fit | The residual is small
</blackboard-graph>`),
  });
  assert.deepEqual(await core.call("graphs/list"), []);
  const seen: string[] = [];
  core.on("graphs/changed", (event) => seen.push(event.name));
  await core.call("channel/send", { text: "make a knowledge graph" });
  const listed = await core.call("graphs/list");
  assert.equal(listed[0]?.name, "reading");
  assert.equal(listed[0]?.items, 1);
  assert.equal(listed[0]?.about, "Papers on the fit");
  assert.equal(listed[0]?.timeline.length, 16);
  const file = await core.call("graphs/read", { name: "reading" });
  assert.equal(file.items[0]?.title, "Envelope");
  assert.equal(file.items[0]?.links[0], "https://example.com/fit");
  assert.equal(file.items[0]?.note, "The residual is small");
  const created = await core.call("graphs/create", { name: "Notes" });
  assert.equal(created.name, "notes");
  assert.equal(created.items, 0);
  assert.deepEqual(
    (await core.call("graphs/list")).map((graph) => graph.name),
    ["reading", "notes"],
  );
  assert.deepEqual(seen, ["reading", "notes"]);
});

test("a PDF sent with the A-Lab draft is read through the backend, opened beside the chat, and graphed", async () => {
  const bodies: { task?: string; messages: { role: string; content: string }[] }[] = [];
  const replies = [CLAIMS_REPLY, CHECKS_REPLY, "C2 is the weakest."];
  const pdf = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55, 255, 0]);
  const core = createPagesCore({
    url: "https://chat.example/proxy",
    wait: async () => {},
    readPdf: async (bytes) => {
      assert.deepEqual([...bytes], [...pdf]);
      return READ;
    },
    fetch: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ text: replies.shift() }), { status: 200 });
    },
  });
  const opened: string[] = [];
  core.on("artefacts/changed", (changed) => opened.push(changed.path));
  const sent = await core.call("channel/send", {
    text: SEED_DRAFT,
    attachments: [{ kind: "bytes", name: "attention.pdf", base64: Buffer.from(pdf).toString("base64") }],
  });
  assert.deepEqual(sent.files, ["artefacts/attention.html"]);
  assert.ok(opened.length >= 4 && opened.every((path) => path === "artefacts/attention.html"));
  assert.deepEqual(
    bodies.map((body) => body.task),
    ["claims", "claims"],
  );
  assert.ok(
    bodies.every(
      (body) => body.messages.length <= 20 && body.messages.every((m) => m.content.length <= 4000),
    ),
  );
  assert.equal(JSON.stringify(bodies).includes("s41586"), false);

  const history = await core.call("channel/history");
  assert.equal(history[0]?.text, "");
  assert.deepEqual(
    history[0]?.attachments?.map((file) => [file.name, file.role, file.path, file.bytes]),
    [["attention.pdf", "pdf", "papers/attention.pdf", pdf.byteLength]],
  );
  assert.equal(history[1]?.paper, "artefacts/attention.html");
  assert.match(history[1]?.text ?? "", /^2 claims in Attention Is All You Need\./);

  const file = await core.call("files/read", { path: "papers/attention.pdf" });
  assert.deepEqual([...Buffer.from(file.base64 ?? "", "base64")], [...pdf]);
  const { html } = await core.call("artefacts/read", { path: "artefacts/attention.html" });
  assert.equal(readPaper(html)?.pdf, "papers/attention.pdf");
  assert.equal(readPaper(html)?.claims.length, 2);

  // The next question carries the paper's claims, and the empty attachment line is left out.
  await core.call("channel/send", { text: "Which claim is weakest?" });
  const follow = bodies[2];
  assert.equal(follow?.task, undefined);
  assert.match(
    follow?.messages[0]?.content ?? "",
    /Attention Is All You Need[\s\S]*C2 \(p\. 1\): It reaches 28\.4 BLEU\./,
  );
  assert.ok(follow?.messages.every((message) => message.content.trim()));
});

test("a file that is not a PDF is refused before anything is sent", async () => {
  let called = false;
  const core = createPagesCore({
    url: "https://chat.example/proxy",
    fetch: async () => {
      called = true;
      return new Response("{}");
    },
  });
  await assert.rejects(
    () =>
      core.call("channel/send", {
        text: "",
        attachments: [{ kind: "bytes", name: "notes.docx", base64: "AA==" }],
      }),
    /Attach a PDF/,
  );
  assert.equal(called, false);
  assert.deepEqual(await core.call("channel/history"), []);
});
