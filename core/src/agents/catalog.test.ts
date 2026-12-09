import assert from "node:assert/strict";
import { test } from "node:test";
import { buildHarnessCatalog, groupsFromOpencodeConfig } from "./catalog.js";

test("the catalog groups models by harness and says when a provider cannot run", () => {
  const catalog = buildHarnessCatalog({
    present: (command) => command === "opencode",
    logins: [{ harness: "claude", state: "absent", detail: "Not signed in" }],
    keys: [
      { provider: "openrouter", source: null },
      { provider: "anthropic", source: "file" },
      { provider: "openai", source: null },
    ],
    openRouter: [
      { id: "qwen/qwen3-coder", name: "Qwen" },
      { id: "deepseek/deepseek-v3.2", name: "DeepSeek" },
    ],
    live: { codex: [{ id: "account-model", name: "Account model", effort: true }] },
    opencodeGroups: groupsFromOpencodeConfig({
      provider: {
        groq: { models: { "llama-3.3-70b": { name: "Llama 3.3" } } },
        openrouter: { models: { skip: {} } },
      },
    }),
  });
  const opencode = catalog.find((item) => item.harness === "opencode");
  const claude = catalog.find((item) => item.harness === "claude-code");
  const codex = catalog.find((item) => item.harness === "codex");
  assert.deepEqual(
    opencode?.groups.map((group) => [group.label, group.models.map((model) => model.name)]),
    [
      ["OpenRouter", ["Qwen", "DeepSeek"]],
      ["groq", ["Llama 3.3"]],
    ],
  );
  assert.equal(opencode?.installed, true);
  assert.equal(opencode?.readiness.find((item) => item.provider === "openrouter")?.ok, false);
  assert.equal(opencode?.readiness.find((item) => item.provider === "openrouter")?.fixes[0]?.kind, "key");
  assert.equal(claude?.installed, false);
  assert.match(claude?.installWarning ?? "", /not installed/);
  assert.equal(claude?.readiness[0]?.ok, true);
  assert.equal(codex?.installed, false);
  assert.equal(codex?.readiness[0]?.ok, false);
  assert.deepEqual(
    codex?.readiness[0]?.fixes.map((fix) => fix.kind),
    ["login", "key"],
  );
  assert.equal(claude?.groups[0]?.models[0]?.id, "claude-haiku-4-5");
  // Codex lists what its account reports; Claude Code falls back to the known three.
  assert.equal(codex?.groups[0]?.models[0]?.id, "account-model");
});

test("a Codex agent with no model writes no model, so the account default runs", async () => {
  const { providerEnv } = await import("./providers.js");
  assert.deepEqual(providerEnv({ command: "codex-acp", provider: "openai" }, undefined, "codex"), {});
  assert.equal(
    JSON.parse(
      providerEnv({ command: "codex-acp", provider: "openai" }, undefined, "codex", "high").CODEX_CONFIG ??
        "",
    ).model,
    undefined,
  );
});
