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
  const sending = core.call("channel/send", { text: "hello" });
  const shown = await core.call("channel/history");
  assert.deepEqual(
    shown.map((message) => message.text),
    ["hello"],
  );
  assert.equal(shown[0]?.from, "user");
  release(new Response(JSON.stringify({ text: "hello back" }), { status: 200 }));
  const sent = await sending;
  assert.equal(sent.files.length, 0);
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
