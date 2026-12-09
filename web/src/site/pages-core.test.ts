import assert from "node:assert/strict";
import { test } from "node:test";
import { createPagesCore, isPagesChat, isPublicHostname } from "./pages-core";

test("the public site is the pages host, not a shell, a hosted env, or a machine with no proxy URL", () => {
  assert.equal(isPublicHostname("blackboard-research.com"), true);
  assert.equal(isPublicHostname("d111111abcdef8.cloudfront.net"), true);
  assert.equal(isPublicHostname("localhost"), false);
  assert.equal(isPagesChat("blackboard-research.com", false, false), true);
  assert.equal(isPagesChat("blackboard-research.com", true, false), false);
  assert.equal(isPagesChat("blackboard-research.com", false, true), false);
});

test("a send posts the text and no key, then both lines are in the channel", async () => {
  let body = "";
  const core = createPagesCore({
    url: "https://chat.example/proxy",
    fetch: async (_url, init) => {
      body = String(init?.body);
      return new Response(JSON.stringify({ text: "hello back" }), { status: 200 });
    },
  });
  const roster = await core.call("agents/roster");
  assert.equal(roster.length, 1);
  assert.equal(roster[0]?.harness, "opencode");
  assert.equal(roster[0]?.name, "OpenCode");
  const sent = await core.call("channel/send", { text: "hello" });
  assert.equal(sent.files.length, 0);
  assert.equal(body.includes("sk-or-"), false);
  assert.equal(body.includes("authorization"), false);
  assert.match(body, /"role":"user"/);
  const history = await core.call("channel/history");
  assert.deepEqual(
    history.map((message) => message.text),
    ["hello", "hello back"],
  );
  await assert.rejects(() => core.call("keys/set", { provider: "openrouter", key: "sk-or-test" }), /server/);
});
