import assert from "node:assert/strict";
import { test } from "node:test";
import type { KeyStatus, LoginStatus, ProviderReadiness } from "@lilac/core/protocol";
import { accountForHarness, accountRows } from "./accounts";

const logins: LoginStatus[] = [
  { harness: "claude", state: "plan", detail: "Subscription login" },
  { harness: "codex", state: "absent", detail: "Not logged in" },
];

const keys: KeyStatus[] = [
  { provider: "openrouter", envVar: "OPENROUTER_API_KEY", source: "file" },
  { provider: "anthropic", envVar: "ANTHROPIC_API_KEY", source: null },
  { provider: "openai", envVar: "OPENAI_API_KEY", source: null },
];

test("account rows name the three harnesses from the probe", () => {
  const view = (row: ReturnType<typeof accountRows>[number]) => ({
    id: row.id,
    kind: row.kind,
    text: row.text,
    login: row.login ?? null,
  });
  assert.deepEqual(accountRows(logins, keys).map(view), [
    { id: "claude", kind: "plan", text: "Claude Code: logged in with your Claude plan", login: null },
    { id: "codex", kind: "absent", text: "Codex: not logged in", login: "codex" },
    { id: "opencode", kind: "key", text: "OpenCode: using OpenRouter API key", login: null },
  ]);
});

test("a missing probe does not offer Log in yet", () => {
  const rows = accountRows(undefined, undefined);
  assert.deepEqual(
    rows.map((row) => row.text),
    ["Claude Code: …", "Codex: …", "OpenCode: …"],
  );
  assert.equal(
    rows.some((row) => row.login),
    false,
  );
});

test("the edit modal uses the catalog warning until the probe answers", () => {
  const readiness: ProviderReadiness = {
    provider: "openai",
    ok: false,
    warning: "Codex needs a login or an API key.",
    fixes: [
      { kind: "login", harness: "codex" },
      { kind: "key", provider: "openai" },
    ],
  };
  const waiting = accountForHarness("codex", readiness, "Codex", undefined, undefined);
  assert.equal(waiting.text, "Codex needs a login or an API key.");
  assert.equal(waiting.login, "codex");

  const live = accountForHarness("codex", readiness, "Codex", logins, keys);
  assert.equal(live.text, "Codex: not logged in");
  assert.equal(live.login, "codex");
});

test("OpenCode without a key stays absent and has no CLI login", () => {
  const row = accountForHarness(
    "opencode",
    { provider: "openrouter", ok: false, warning: "OpenRouter key is not set.", fixes: [] },
    "OpenCode",
    logins,
    keys.map((key) => ({ ...key, source: null })),
  );
  assert.equal(row.text, "OpenCode: OpenRouter key is not set");
  assert.equal(row.login, undefined);
});
