import assert from "node:assert/strict";
import { test } from "node:test";
import { attachMcpSession } from "./mcp.js";

function tick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

test("request_login waits on URL elicitation and the tool result has no code", async () => {
  const writes: Array<Record<string, unknown>> = [];
  const session = attachMcpSession({
    agent: "Lead",
    write: (message) => writes.push(message as Record<string, unknown>),
    call: async (method) => {
      if (method === "logins/begin") {
        return {
          state: "prompt",
          id: "login-1",
          url: "https://github.com/login/device",
          code: "ABCD-EFGH",
        };
      }
      if (method === "logins/wait") return { ok: true };
      if (method === "logins/cancel") return null;
      throw new Error(`unexpected ${method}`);
    },
  });
  await session.onLine(
    JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { capabilities: { elicitation: { form: {}, url: {} } } },
    }),
  );
  const pending = session.onLine(
    JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "request_login", arguments: { service: "gh" } },
    }),
  );
  await tick();
  const elicit = writes.find((message) => message.method === "elicitation/create");
  assert.ok(elicit);
  const params = elicit?.params as { message: string; url: string; elicitationId: string; mode: string };
  assert.equal(params.mode, "url");
  assert.equal(params.url, "https://github.com/login/device");
  assert.match(params.message, /ABCD-EFGH/);
  await session.onLine(
    JSON.stringify({
      jsonrpc: "2.0",
      id: elicit?.id,
      result: { action: "accept", content: { key: "gho_example" } },
    }),
  );
  await pending;
  const reply = writes.find((message) => message.id === 2);
  const body = JSON.stringify(reply);
  assert.match(body, /Signed in to GitHub/);
  assert.equal(body.includes("ABCD-EFGH"), false);
  assert.equal(body.includes("gho_example"), false);
  const done = writes.find((message) => message.method === "notifications/elicitation/complete");
  assert.ok(done);
  assert.equal((done.params as { elicitationId: string }).elicitationId, params.elicitationId);
});
