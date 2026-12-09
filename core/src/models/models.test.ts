import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { keyEnvName, PROVIDER_KEY_ENV, providerEnv } from "../agents/providers.js";
import { commandForHarness, registerAgents } from "../agents/registry.js";
import { Orchestrator } from "../orchestrator.js";
import { openProject } from "../project.js";
import { MODEL_HOSTS, networkPolicy } from "../sandbox/network.js";
import { Trace } from "../trace.js";
import { startFakeOpenRouter } from "./fake-openrouter.js";
import { envKeys, fileKeys, Keys } from "./keys.js";
import { fetchCatalog, fetchKeyInfo, RECOMMENDED_MODELS } from "./openrouter.js";
import { REDACTED, redact } from "./redact.js";
import { Spend } from "./spend.js";

const KEY = "sk-or-v1-fake";

async function tempDir() {
  return realpath(await mkdtemp(path.join(tmpdir(), "lilac-models-")));
}

test("opencode and openrouter expand to OpenCode's own config, with no key in it", () => {
  const { opencode } = registerAgents({ opencode: { provider: "openrouter", model: "qwen/qwen3-coder" } });
  assert.equal(opencode.command, "opencode");
  assert.deepEqual(opencode.args, ["acp"]);
  const config = JSON.parse(opencode.env?.OPENCODE_CONFIG_CONTENT ?? "");
  assert.equal(config.model, "openrouter/qwen/qwen3-coder");
  assert.deepEqual(Object.keys(config.provider.openrouter.models), ["qwen/qwen3-coder"]);
  assert.ok(!JSON.stringify(config).includes("apiKey"));
  assert.equal(keyEnvName(opencode), "OPENROUTER_API_KEY");
});

test("opencode and anthropic expand to OpenCode config with the key only in env", () => {
  const { opencode } = registerAgents({ opencode: { provider: "anthropic", model: "claude-haiku-4-5" } });
  const config = JSON.parse(opencode.env?.OPENCODE_CONFIG_CONTENT ?? "");
  assert.equal(config.model, "anthropic/claude-haiku-4-5");
  assert.equal(config.provider.anthropic.options.apiKey, "{env:ANTHROPIC_API_KEY}");
  assert.ok(!JSON.stringify(config).includes("sk-ant"));
  assert.equal(keyEnvName(opencode), "ANTHROPIC_API_KEY");
});

test("codex launches codex-acp and puts the model in Codex config, not the key", () => {
  const { codex } = registerAgents({ codex: { provider: "openai", model: "gpt-5.5" } });
  assert.equal(codex.command, "codex-acp");
  assert.equal(commandForHarness("codex").command, "codex-acp");
  assert.equal(JSON.parse(codex.env?.CODEX_CONFIG ?? "").model, "gpt-5.5");
  assert.equal(JSON.stringify(codex.env).includes("sk-"), false);
  assert.equal(keyEnvName(codex), "CODEX_API_KEY");
});

test("a table named Theory with harness codex is the Codex adapter", () => {
  const { Theory } = registerAgents({
    Theory: { harness: "codex", command: "echo-agent", provider: "openai", model: "gpt-5.5" },
  });
  assert.equal(Theory.harness, "codex");
  assert.equal(Theory.command, "echo-agent");
  assert.equal(JSON.parse(Theory.env?.CODEX_CONFIG ?? "").model, "gpt-5.5");
  assert.throws(() => registerAgents({ Theory: { command: "x", harness: "nope" as "codex" } }), /harness/);
});

test("claude with provider anthropic sets model env and reads ANTHROPIC_API_KEY", () => {
  const { claude } = registerAgents({ claude: { provider: "anthropic", model: "claude-haiku-4-5" } });
  assert.equal(claude.env?.ANTHROPIC_MODEL, "claude-haiku-4-5");
  assert.equal(keyEnvName(claude), "ANTHROPIC_API_KEY");
});

test("claude reaches openrouter through the Anthropic base URL, for anthropic models only", () => {
  const { claude } = registerAgents({
    claude: { provider: "openrouter", model: "anthropic/claude-haiku-4.5" },
  });
  assert.equal(claude.command, "claude-agent-acp");
  assert.equal(claude.env?.ANTHROPIC_BASE_URL, "https://openrouter.ai/api");
  assert.equal(claude.env?.ANTHROPIC_API_KEY, "");
  assert.equal(claude.env?.ANTHROPIC_MODEL, "anthropic/claude-haiku-4.5");
  assert.equal(keyEnvName(claude), "ANTHROPIC_AUTH_TOKEN");
  assert.throws(
    () =>
      providerEnv({ command: "claude-agent-acp", provider: "openrouter" }, "qwen/qwen3-coder", "claude-code"),
    /anthropic/,
  );
});

test("a provider needs a model, an explicit env entry wins, and a plain agent is untouched", () => {
  assert.throws(() => registerAgents({ opencode: { provider: "openrouter" } }), /needs a model/);
  assert.throws(() => registerAgents({ custom: {} }), /needs a command/);
  const { opencode } = registerAgents({
    opencode: { provider: "openrouter", model: "a/b", env: { OPENCODE_CONFIG_CONTENT: "{}" } },
  });
  assert.equal(opencode.env?.OPENCODE_CONFIG_CONTENT, "{}");
  const { claude } = registerAgents({
    claude: { command: "claude-agent-acp", env: { ANTHROPIC_MODEL: "x" } },
  });
  assert.deepEqual(claude.env, { ANTHROPIC_MODEL: "x" });
  assert.equal(keyEnvName(claude), undefined);
});

test("openrouter.ai is in the default network allowlist", () => {
  for (const host of MODEL_HOSTS) assert.ok(networkPolicy().allow.includes(host));
});

test("keys: the environment wins over the file, and the file is written for its owner only", async () => {
  const dir = await tempDir();
  try {
    const file = path.join(dir, "config", "keys.json");
    const keys = new Keys([envKeys((p) => PROVIDER_KEY_ENV[p], {}), fileKeys(file)]);
    assert.equal(await keys.find("openrouter"), undefined);
    await keys.set("openrouter", "file-key-123456");
    assert.deepEqual(await keys.find("openrouter"), { key: "file-key-123456", source: "file" });
    await keys.set("anthropic", "file-ant-key-123456");
    assert.deepEqual(await keys.find("anthropic"), { key: "file-ant-key-123456", source: "file" });
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    const withEnv = new Keys([
      envKeys((p) => PROVIDER_KEY_ENV[p], { OPENROUTER_API_KEY: "env-key-123456" }),
      fileKeys(file),
    ]);
    assert.deepEqual(await withEnv.find("openrouter"), { key: "env-key-123456", source: "env" });
    await keys.set("openrouter", null);
    assert.equal(await keys.find("openrouter"), undefined);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test("a key file other users can read is refused", async (t) => {
  if (process.platform === "win32") return t.skip("no POSIX modes");
  const dir = await tempDir();
  try {
    const file = path.join(dir, "keys.json");
    await writeFile(file, '{"openrouter":"k"}', { mode: 0o644 });
    await assert.rejects(fileKeys(file).get("openrouter"), /chmod 600/);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test("redaction scrubs key shapes and exact secrets from nested events", () => {
  const event = {
    kind: "update",
    text: `Authorization: Bearer abcdefghijklmnopqrstuv and sk-or-v1-abcdef123456 and odd-secret-value`,
  };
  const clean = JSON.stringify(redact(event, ["odd-secret-value"]));
  assert.ok(!/abcdefghijklmnopqrstuv|sk-or-v1-abcdef|odd-secret/.test(clean));
  assert.ok(clean.includes(REDACTED));
  assert.equal(redact(event, []).kind, "update");
  const trace = new Trace();
  trace.addSecret("plain-secret-token");
  trace.record({ agent: "a", kind: "error", message: "failed with plain-secret-token" });
  assert.equal(JSON.stringify(trace.events), JSON.stringify(trace.events).replace("plain-secret-token", ""));
});

test("the catalog lists recommended models from the public API with price per million tokens", async () => {
  const fake = await startFakeOpenRouter();
  try {
    const models = await fetchCatalog(fake.baseUrl, RECOMMENDED_MODELS);
    // The fake lacks most recommended ids; they are skipped rather than invented.
    assert.deepEqual(
      models.map((model) => model.id),
      ["qwen/qwen3-coder", "openai/gpt-oss-120b"],
    );
    assert.equal(models[0].contextLength, 262144);
    assert.ok(Math.abs(models[0].inputUsdPerM - 0.3) < 1e-9);
    assert.ok(Math.abs(models[0].outputUsdPerM - 1) < 1e-9);
    assert.equal(fake.requests[0].authorization, undefined);
  } finally {
    await fake.close();
  }
});

test("spend counts growth of the key's usage, persists it, and refuses a turn at the cap", async () => {
  const fake = await startFakeOpenRouter();
  const dir = await tempDir();
  try {
    const keys = new Keys([envKeys((p) => PROVIDER_KEY_ENV[p], { OPENROUTER_API_KEY: KEY })]);
    const spend = new Spend(dir, keys, 0.5, (key) => fetchKeyInfo(key, fake.baseUrl));
    assert.equal((await spend.guard())?.spentUsd, 0);
    fake.usage += 0.25;
    assert.ok(Math.abs(((await spend.read())?.spentUsd ?? 0) - 0.25) < 1e-9);
    assert.equal((await spend.read())?.keyLimitRemainingUsd, 5 - fake.usage);
    // A new process keeps the saved total and counts only growth after its own first reading.
    const again = new Spend(dir, keys, 0.5, (key) => fetchKeyInfo(key, fake.baseUrl));
    assert.ok(Math.abs(((await again.read())?.spentUsd ?? 0) - 0.25) < 1e-9);
    fake.usage += 0.3;
    await assert.rejects(again.guard(), /Budget reached/);
    assert.ok((await readFile(path.join(dir, ".lilac", "spend.json"), "utf8")).includes("spentUsd"));
    // No key, nothing to measure.
    assert.equal(await new Spend(dir, new Keys([]), 1).read(), undefined);
  } finally {
    await fake.close();
    await rm(dir, { recursive: true });
  }
});

test("opencode through lilac reaches a fake OpenRouter with the key in its environment only", {
  timeout: 90_000,
}, async () => {
  const fake = await startFakeOpenRouter({ reply: "hello from the fake gateway" });
  const dir = await tempDir();
  const saved = { base: process.env.OPENROUTER_BASE_URL, fetch: process.env.OPENCODE_DISABLE_MODELS_FETCH };
  process.env.OPENROUTER_BASE_URL = fake.baseUrl;
  let orchestrator: Orchestrator | undefined;
  try {
    await writeFile(
      path.join(dir, "lilac.toml"),
      '[agents.opencode]\nprovider = "openrouter"\nmodel = "qwen/qwen3-coder"\n\n[budget]\nmax_usd = 0.015\n',
    );
    const project = await openProject(dir);
    const trace = new Trace();
    const keys = new Keys([envKeys((p) => PROVIDER_KEY_ENV[p], { OPENROUTER_API_KEY: KEY })]);
    const spend = new Spend(dir, keys, project.config.budget?.max_usd);
    orchestrator = new Orchestrator(project, trace, undefined, { keys, spend });

    await orchestrator.route("say hi");
    const chats = fake.requests.filter((request) => request.url.endsWith("/chat/completions"));
    assert.ok(chats.length > 0);
    assert.ok(chats.every((request) => request.authorization === `Bearer ${KEY}`));
    const reply = trace.events.flatMap((event) =>
      event.kind === "update" &&
      event.update.sessionUpdate === "agent_message_chunk" &&
      event.update.content.type === "text"
        ? [event.update.content.text]
        : [],
    );
    assert.equal(reply.join(""), "hello from the fake gateway");
    const budget = trace.events.find((event) => event.kind === "budget");
    assert.ok(budget && budget.kind === "budget" && budget.maxUsd === 0.015 && budget.spentUsd > 0.015);
    assert.ok(!JSON.stringify(trace.events).includes(KEY));

    // The turn pushed spend past the cap, so the next one is refused before it reaches the gateway.
    const before = fake.requests.length;
    await orchestrator.route("again");
    assert.ok(trace.events.some((event) => event.kind === "error" && /Budget reached/.test(event.message)));
    assert.ok(fake.requests.slice(before).every((request) => !request.url.endsWith("/chat/completions")));
    project.close();
  } finally {
    await orchestrator?.close();
    for (const [name, value] of [
      ["OPENROUTER_BASE_URL", saved.base],
      ["OPENCODE_DISABLE_MODELS_FETCH", saved.fetch],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await fake.close();
    await rm(dir, { recursive: true });
  }
});

test("a missing anthropic key stops the session with a hint, and names no key", async () => {
  const dir = await tempDir();
  try {
    await writeFile(
      path.join(dir, "lilac.toml"),
      '[agents.claude]\nprovider = "anthropic"\nmodel = "claude-haiku-4-5"\n',
    );
    const project = await openProject(dir);
    const trace = new Trace();
    const orchestrator = new Orchestrator(project, trace, undefined, { keys: new Keys([]) });
    await orchestrator.route("@claude hi");
    assert.ok(
      trace.events.some((event) => event.kind === "error" && /ANTHROPIC_API_KEY/.test(event.message)),
    );
    project.close();
  } finally {
    await rm(dir, { recursive: true });
  }
});

test("a missing key stops the session with a hint, and names no key", async () => {
  const dir = await tempDir();
  try {
    await writeFile(
      path.join(dir, "lilac.toml"),
      '[agents.opencode]\nprovider = "openrouter"\nmodel = "a/b"\n',
    );
    const project = await openProject(dir);
    const trace = new Trace();
    const orchestrator = new Orchestrator(project, trace, undefined, { keys: new Keys([]) });
    await orchestrator.route("hi");
    assert.ok(
      trace.events.some((event) => event.kind === "error" && /OPENROUTER_API_KEY/.test(event.message)),
    );
    project.close();
  } finally {
    await rm(dir, { recursive: true });
  }
});
