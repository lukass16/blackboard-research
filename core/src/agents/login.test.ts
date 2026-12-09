import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { Keys } from "../models/keys.js";
import { Orchestrator } from "../orchestrator.js";
import { openProject } from "../project.js";
import type { LoginStatus } from "../protocol.js";
import { Trace } from "../trace.js";
import {
  cachePlanLogins,
  claudePlan,
  codexPlan,
  loginShellLine,
  planLoginLine,
  prepareSessionEnv,
  readPlanLogins,
  runLoginCommand,
  sessionAuth,
} from "./login.js";
import { echoAgent } from "./registry.js";

const NONE: LoginStatus[] = [
  { harness: "claude", state: "absent", detail: "Not signed in" },
  { harness: "codex", state: "absent", detail: "Not signed in" },
];

test("claude auth status: a claude.ai login is a plan, console and a missing CLI are not", () => {
  assert.deepEqual(
    claudePlan({ code: 0, stdout: '{"loggedIn":true,"authMethod":"claude.ai"}', stderr: "" }),
    {
      harness: "claude",
      state: "plan",
      detail: "Subscription login",
    },
  );
  assert.equal(
    claudePlan({ code: 0, stdout: '{"loggedIn":true,"authMethod":"console"}', stderr: "" }).state,
    "absent",
  );
  assert.equal(
    claudePlan({ code: 1, stdout: '{"loggedIn":false,"authMethod":"none"}', stderr: "" }).detail,
    "Not signed in",
  );
  assert.deepEqual(claudePlan({ code: 127, stdout: "", stderr: "not found" }), {
    harness: "claude",
    state: "absent",
    detail: "CLI not found",
  });
});

test("codex login status: ChatGPT is a plan, and an API-key line is not copied through", () => {
  assert.deepEqual(codexPlan({ code: 0, stdout: "", stderr: "Logged in using ChatGPT\n" }), {
    harness: "codex",
    state: "plan",
    detail: "Subscription login",
  });
  const apiKey = codexPlan({ code: 0, stdout: "", stderr: "Logged in using an API key - sk-proj-secret\n" });
  assert.equal(apiKey.state, "absent");
  assert.equal(JSON.stringify(apiKey).includes("sk-proj"), false);
  assert.equal(codexPlan({ code: 1, stdout: "", stderr: "Not logged in\n" }).detail, "Not signed in");
});

test("readPlanLogins asks the official CLIs and drops the account text", async () => {
  const calls: string[] = [];
  const logins = await readPlanLogins(async (command, args) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (command === "claude") {
      return { code: 0, stdout: '{"loggedIn":true,"authMethod":"claude.ai","email":"a@b.c"}', stderr: "" };
    }
    return { code: 0, stdout: "", stderr: "Logged in using ChatGPT" };
  });
  assert.deepEqual(calls, ["claude auth status", "codex login status"]);
  assert.deepEqual(
    logins.map((login) => login.detail),
    ["Subscription login", "Subscription login"],
  );
  assert.equal(JSON.stringify(logins).includes("a@b.c"), false);
});

test("a CLI missing from PATH falls through to the adapter binary", async () => {
  const calls: string[] = [];
  const logins = await readPlanLogins(async (command, args) => {
    calls.push(args.join(" "));
    if (command === "claude" || command === "codex") return { code: 127, stdout: "", stderr: "" };
    if (args[0] === "auth") {
      return { code: 0, stdout: '{"loggedIn":true,"authMethod":"claude.ai"}', stderr: "" };
    }
    return { code: 0, stdout: "", stderr: "Logged in using ChatGPT" };
  });
  assert.deepEqual(
    logins.map((login) => login.state),
    ["plan", "plan"],
  );
  assert.ok(calls.includes("auth status"));
  assert.ok(calls.includes("login status"));
});

test("the terminal login line runs the official CLI and does not carry a token", () => {
  const marker = "lilac-login-01234567-89ab-cdef-0123-456789abcdef";
  assert.deepEqual(loginShellLine("claude auth login", marker), {
    line: `/bin/sh -c 'claude auth login; printf "\\033]${marker}\\007"'\n`,
    mark: `\u001b]${marker}\u0007`,
  });
  assert.deepEqual(
    loginShellLine("codex login", marker).line,
    `/bin/sh -c 'codex login; printf "\\033]${marker}\\007"'\n`,
  );
  const quoted = loginShellLine("'/opt/My CLI/claude' auth login", marker);
  assert.equal(
    quoted.line,
    "printf %s Jy9vcHQvTXkgQ0xJL2NsYXVkZScgYXV0aCBsb2dpbjsgcHJpbnRmICJcMDMzXWxpbGFjLWxvZ2luLTAxMjM0NTY3LTg5YWItY2RlZi0wMTIzLTQ1Njc4OWFiY2RlZlwwMDci | base64 -d | /bin/sh\n",
  );
  assert.equal(quoted.mark, `\u001b]${marker}\u0007`);
  assert.throws(() => loginShellLine("claude auth login", "lilac-login-';touch"));
});

test("plan login prefers the named CLI and still names the official command", () => {
  const marker = "lilac-login-01234567-89ab-cdef-0123-456789abcdef";
  const claude = planLoginLine("claude", marker);
  const codex = planLoginLine("codex", marker);
  assert.equal(claude.line.includes("claude auth login"), true);
  assert.equal(claude.line.includes("auth status"), false);
  assert.equal(claude.mark, `\u001b]${marker}\u0007`);
  assert.equal(codex.line.includes("codex login"), true);
  assert.equal(codex.line.includes("login status"), false);
  assert.equal(claude.line.includes("sk-ant"), false);
});

test("inside Electron the bundled Codex fallback runs the helper as Node", () => {
  const marker = "lilac-login-01234567-89ab-cdef-0123-456789abcdef";
  const plain = planLoginLine("codex", marker);
  // Without the adapter installed there is no bundled fallback to check.
  if (!plain.line.includes("codex.js")) return;
  assert.equal(plain.line.includes("ELECTRON_RUN_AS_NODE"), false);
  Object.defineProperty(process.versions, "electron", { value: "39.0.0", configurable: true });
  try {
    assert.match(
      planLoginLine("codex", marker).line,
      /\/usr\/bin\/env ELECTRON_RUN_AS_NODE=1 \S+ \S+codex\.js login/,
    );
  } finally {
    delete (process.versions as Record<string, string | undefined>).electron;
  }
});

test("a missing CLI is not a plan login", async () => {
  const result = await runLoginCommand("lilac-missing-cli-xyz", ["auth", "status"]);
  assert.equal(result.code, 127);
  assert.deepEqual(claudePlan(result), { harness: "claude", state: "absent", detail: "CLI not found" });
});

test("sessionAuth omits keys on a plan login and passes one only when the login is missing", () => {
  const claude = { command: "claude-agent-acp", provider: "anthropic" };
  const plan = sessionAuth(
    "claude-code",
    claude,
    [{ harness: "claude", state: "plan", detail: "Subscription login" }],
    "sk-ant-saved",
  );
  assert.deepEqual(plan.env, {});
  assert.deepEqual(plan.omit, ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]);
  assert.equal(plan.missing, false);

  const fallback = sessionAuth("claude-code", claude, NONE, "sk-ant-saved");
  assert.equal(fallback.env.ANTHROPIC_API_KEY, "sk-ant-saved");
  assert.deepEqual(fallback.omit, []);

  const missing = sessionAuth("claude-code", claude, NONE, undefined);
  assert.equal(missing.missing, true);

  const codex = { command: "echo-agent", provider: "openai" };
  const codexPlanLogin = sessionAuth(
    "codex",
    codex,
    [{ harness: "codex", state: "plan", detail: "Subscription login" }],
    "sk-saved",
  );
  assert.equal(codexPlanLogin.env.DEFAULT_AUTH_REQUEST, '{"methodId":"chat-gpt"}');
  assert.equal(codexPlanLogin.env.CODEX_API_KEY, undefined);
  const codexKey = sessionAuth("codex", codex, NONE, "sk-saved");
  assert.equal(codexKey.env.CODEX_API_KEY, "sk-saved");
  assert.equal(codexKey.env.DEFAULT_AUTH_REQUEST, '{"methodId":"api-key"}');
});

test("prepareSessionEnv uses the roster harness, not the member name or the command", () => {
  // Theory's command is the fake adapter. Nothing in the name or command says Codex.
  const spec = { command: "echo-agent", provider: "openai", model: "gpt-5.5" };
  const plan = prepareSessionEnv({
    harness: "codex",
    agent: "Theory",
    spec,
    logins: [{ harness: "codex", state: "plan", detail: "Subscription login" }],
    key: "sk-saved",
  });
  assert.equal(plan.env.DEFAULT_AUTH_REQUEST, '{"methodId":"chat-gpt"}');
  assert.equal(JSON.parse(plan.env.CODEX_CONFIG).model, "gpt-5.5");
  assert.equal(plan.env.CODEX_API_KEY, undefined);
  assert.deepEqual(plan.omit, ["OPENAI_API_KEY", "CODEX_API_KEY"]);

  const key = prepareSessionEnv({ harness: "codex", agent: "Theory", spec, logins: NONE, key: "sk-saved" });
  assert.equal(key.env.CODEX_API_KEY, "sk-saved");
  assert.equal(key.env.DEFAULT_AUTH_REQUEST, '{"methodId":"api-key"}');
});

/** The echo agent, launched under the claude or codex name, records the credentials it received. */
async function credentialsSeen(
  agent: "claude" | "codex",
  {
    plan,
    key,
    parent,
    explicitKey,
    table,
    harness,
  }: {
    plan: boolean;
    key?: string;
    parent?: string;
    explicitKey?: string;
    /** Agent table name. Defaults to the program. Theory is a roster name, not a program. */
    table?: string;
    harness?: "claude-code" | "codex";
  },
) {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-login-"));
  const envFile = path.join(dir, "env.json");
  const provider = agent === "claude" ? "anthropic" : "openai";
  const model = agent === "claude" ? "claude-haiku-4-5" : "gpt-5.5";
  const args = (echoAgent.args ?? []).map((arg) => JSON.stringify(arg)).join(", ");
  const parentName = agent === "claude" ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY";
  const previous = process.env[parentName];
  const explicit = explicitKey ? `\n${parentName} = ${JSON.stringify(explicitKey)}\n` : "\n";
  const name = table ?? agent;
  const harnessLine = harness ? `harness = "${harness}"\n` : "";
  await writeFile(
    path.join(dir, "lilac.toml"),
    `[agents.${name}]
${harnessLine}command = ${JSON.stringify(echoAgent.command)}
args = [${args}]
provider = "${provider}"
model = "${model}"

[agents.${name}.env]
LILAC_ECHO_ENV = ${JSON.stringify(envFile)}
ELECTRON_RUN_AS_NODE = "1"${explicit}`,
  );
  if (parent === undefined) delete process.env[parentName];
  else process.env[parentName] = parent;
  const project = await openProject(dir);
  const trace = new Trace();
  const logins: LoginStatus[] = plan
    ? [{ harness: agent, state: "plan", detail: "Subscription login" }]
    : NONE;
  const orchestrator = new Orchestrator(project, trace, undefined, {
    planLogins: async () => logins,
    keys: new Keys([{ source: "file", get: async (name) => (name === provider && key ? key : undefined) }]),
  });
  try {
    await orchestrator.route(`@${name} hi`);
    const reply = trace.events.flatMap((event) =>
      event.kind === "update" &&
      event.update.sessionUpdate === "agent_message_chunk" &&
      event.update.content.type === "text"
        ? [event.update.content.text]
        : [],
    );
    assert.equal(reply.join(""), "hi");
    assert.deepEqual(
      trace.events.filter((event) => event.kind === "error"),
      [],
    );
    if (key) assert.equal(JSON.stringify(trace.events).includes(key), false);
    return JSON.parse(await readFile(envFile, "utf8")) as Record<string, string | null>;
  } finally {
    await orchestrator.close();
    project.close();
    if (previous === undefined) delete process.env[parentName];
    else process.env[parentName] = previous;
    await rm(dir, { recursive: true });
  }
}

describe("fake adapter credentials", { concurrency: false }, () => {
  test("a fake claude adapter receives no API key when the CLI subscription login is present", async () => {
    const seen = await credentialsSeen("claude", {
      plan: true,
      key: "sk-ant-saved-key",
      parent: "sk-ant-parent-key",
    });
    assert.equal(seen.ANTHROPIC_API_KEY, null);
    assert.equal(seen.ANTHROPIC_AUTH_TOKEN, null);
  });

  test("a fake claude adapter receives the API key only when the login is missing", async () => {
    const seen = await credentialsSeen("claude", { plan: false, key: "sk-ant-saved-key" });
    assert.equal(seen.ANTHROPIC_API_KEY, "sk-ant-saved-key");
  });

  test("a fake codex adapter uses ChatGPT auth on a plan login and the API key otherwise", async () => {
    const plan = await credentialsSeen("codex", { plan: true, key: "sk-saved-key", parent: "sk-parent-key" });
    assert.equal(plan.CODEX_API_KEY, null);
    assert.equal(plan.OPENAI_API_KEY, null);
    assert.equal(plan.DEFAULT_AUTH_REQUEST, '{"methodId":"chat-gpt"}');

    const key = await credentialsSeen("codex", { plan: false, key: "sk-saved-key" });
    assert.equal(key.CODEX_API_KEY, "sk-saved-key");
    assert.equal(key.DEFAULT_AUTH_REQUEST, '{"methodId":"api-key"}');
  });

  test("a member named Theory with harness codex uses Codex auth, not the table name", async () => {
    const seen = await credentialsSeen("codex", {
      plan: true,
      key: "sk-saved-key",
      parent: "sk-parent-key",
      table: "Theory",
      harness: "codex",
    });
    assert.equal(seen.CODEX_API_KEY, null);
    assert.equal(seen.OPENAI_API_KEY, null);
    assert.equal(seen.DEFAULT_AUTH_REQUEST, '{"methodId":"chat-gpt"}');
  });

  test("an explicit env key in lilac.toml is kept even during a plan login", async () => {
    const seen = await credentialsSeen("claude", { plan: true, explicitKey: "sk-ant-explicit" });
    assert.equal(seen.ANTHROPIC_API_KEY, "sk-ant-explicit");
  });
});

describe("cachePlanLogins", () => {
  const probes = () => {
    const calls = { count: 0 };
    const read = async () => {
      calls.count += 1;
      return NONE;
    };
    return { calls, read };
  };

  test("launches reuse one probe, and callers that arrive together share the in-flight one", async () => {
    const { calls, read } = probes();
    const logins = cachePlanLogins(read);
    await Promise.all([logins.read(), logins.read(), logins.read(), logins.read()]);
    await logins.read();
    assert.equal(calls.count, 1);
  });

  test("refresh always asks the CLIs, and later launches see its answer", async () => {
    const { calls, read } = probes();
    const logins = cachePlanLogins(read);
    await logins.read();
    await logins.refresh();
    await logins.read();
    assert.equal(calls.count, 2);
  });

  test("a result older than the ttl is probed again", async () => {
    const { calls, read } = probes();
    const logins = cachePlanLogins(read, 5);
    await logins.read();
    await new Promise((resolve) => setTimeout(resolve, 15));
    await logins.read();
    assert.equal(calls.count, 2);
  });
});
