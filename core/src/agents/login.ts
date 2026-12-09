import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { LoginStatus } from "../protocol.js";
import { type AgentHarness, HARNESS, keyEnvName, PROVIDER_KEY_ENV, providerEnv } from "./providers.js";
import type { AgentSpec } from "./registry.js";

/**
 * Plan login versus API key. The official CLIs already store a subscription login
 * (`claude auth status`, `codex login status`). When that login is present, the agent
 * process must not receive an API key, because both CLIs prefer the key and bill it
 * instead. The key is passed only when the login is missing.
 */

/** One CLI invocation. Tests pass a fake so nothing is spawned. */
export type LoginCommand = (
  command: string,
  args: string[],
) => Promise<{ code: number; stdout: string; stderr: string }>;

const PLAN: Record<"claude" | "codex", { command: string; args: string[] }> = {
  claude: { command: "claude", args: ["auth", "status"] },
  codex: { command: "codex", args: ["login", "status"] },
};

/** Browser login on the official CLI. These are typed into the terminal, never captured here. */
const LOGIN_ARGS: Record<"claude" | "codex", string[]> = {
  claude: ["auth", "login"],
  codex: ["login"],
};

/** Vars a plan login must remove. A key left in the environment overrides the subscription. */
const OMIT: Record<"claude" | "codex", string[]> = {
  claude: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"],
  codex: ["OPENAI_API_KEY", "CODEX_API_KEY"],
};

/** Codex ACP auth method. ChatGPT reuses `codex login`. `api-key` reads `CODEX_API_KEY`. */
const AUTH_METHOD = {
  plan: JSON.stringify({ methodId: "chat-gpt" }),
  key: JSON.stringify({ methodId: "api-key" }),
};

export type SessionAuth = {
  env: Record<string, string>;
  /** Removed from the child environment unless `lilac.toml` sets them itself. */
  omit: string[];
  /** A gateway was named, and there is neither a plan login nor a key. */
  missing: boolean;
};

/** `claude auth status` JSON. A subscription is `authMethod: "claude.ai"`. Console and API-key logins are not. */
export function claudePlan(result: { code: number; stdout: string; stderr: string }): LoginStatus {
  if (result.code === 127) return { harness: "claude", state: "absent", detail: "CLI not found" };
  const text = result.stdout.trim() || result.stderr.trim();
  let loggedIn = false;
  let method = "";
  try {
    const parsed = JSON.parse(text) as { loggedIn?: boolean; authMethod?: string };
    loggedIn = parsed.loggedIn === true;
    method = parsed.authMethod ?? "";
  } catch {
    loggedIn = /logged in/i.test(text) && !/not logged in/i.test(text);
    method = /claude\.ai/i.test(text) ? "claude.ai" : "";
  }
  const plan = loggedIn && method === "claude.ai";
  return {
    harness: "claude",
    state: plan ? "plan" : "absent",
    detail: plan ? "Subscription login" : "Not signed in",
  };
}

/** `codex login status` prints "Logged in using ChatGPT" for a subscription. An API-key login is not a plan. */
export function codexPlan(result: { code: number; stdout: string; stderr: string }): LoginStatus {
  if (result.code === 127) return { harness: "codex", state: "absent", detail: "CLI not found" };
  const text = `${result.stdout}\n${result.stderr}`;
  const plan = /logged in using chatgpt/i.test(text);
  return {
    harness: "codex",
    state: plan ? "plan" : "absent",
    detail: plan ? "Subscription login" : "Not signed in",
  };
}

/** Ask both official CLIs. The raw output stays here, because it can carry an email or a truncated key. */
export async function readPlanLogins(run: LoginCommand = runLoginCommand): Promise<LoginStatus[]> {
  return Promise.all(
    (["claude", "codex"] as const).map(async (harness) => {
      const result = await askCli(harness, run);
      return harness === "claude" ? claudePlan(result) : codexPlan(result);
    }),
  );
}

/**
 * Probes cost a CLI start each (a Node app: hundreds of ms), and every agent launch asks. This shares
 * one result for `ttlMs`, and one in-flight probe between callers. `read` is for launches; `refresh`
 * always asks the CLIs, so the poll after a sign in sees the change at once.
 */
export function cachePlanLogins(read: () => Promise<LoginStatus[]> = readPlanLogins, ttlMs = 30_000) {
  let cached: { at: number; result: Promise<LoginStatus[]> } | undefined;
  const refresh = () => {
    const result = read();
    cached = { at: Date.now(), result };
    // A probe that threw is not worth keeping.
    result.catch(() => {
      if (cached?.result === result) cached = undefined;
    });
    return result;
  };
  return { read: () => (cached && Date.now() - cached.at < ttlMs ? cached.result : refresh()), refresh };
}

/**
 * The CLI on `PATH` first. A desktop launch often lacks the user's shell `PATH`, so a missing
 * command falls through to the binary the adapter package already ships. Same credential files.
 */
async function askCli(harness: "claude" | "codex", run: LoginCommand) {
  const spec = PLAN[harness];
  const onPath = await run(spec.command, spec.args).catch(() => ({ code: 127, stdout: "", stderr: "" }));
  if (onPath.code !== 127) return onPath;
  const bundled = bundledLogin(harness, spec.args);
  if (!bundled) return onPath;
  return run(bundled.command, bundled.args).catch(() => onPath);
}

/**
 * One shell line for the Terminal tab, plus the byte mark that line prints when the CLI exits.
 * The mark tells the core the command finished. The CLI's own output is not read.
 */
export function planLoginLine(harness: "claude" | "codex", marker: string): { line: string; mark: string } {
  const named = [harness, ...LOGIN_ARGS[harness]];
  const bundled = bundledLogin(harness, LOGIN_ARGS[harness]);
  // The terminal is a login shell, so the user's `claude` / `codex` wins. The adapter binary is
  // the fallback, and it writes the same credential files.
  const fallback = bundled ? shellJoin([bundled.command, ...bundled.args]) : "";
  const command = bundled
    ? `if command -v ${harness} >/dev/null 2>&1; then ${shellJoin(named)}; else ${fallback}; fi`
    : shellJoin(named);
  return loginShellLine(command, marker);
}

/** A fresh completion mark. Safe to embed in a shell line: hex and hyphens only. */
export function planLoginMarker(): string {
  return `lilac-login-${randomUUID()}`;
}

/** `command` is the login to run. `marker` must be `planLoginMarker()` output. */
export function loginShellLine(command: string, marker: string): { line: string; mark: string } {
  if (!/^lilac-login-[0-9a-f-]+$/.test(marker)) throw new Error("bad login marker");
  // printf runs after the CLI exits. The OSC is stripped before the terminal view sees it.
  const script = `${command}; printf "\\033]${marker}\\007"`;
  const mark = `\u001b]${marker}\u0007`;
  // Single quotes work in bash, zsh, and fish. A path that itself needs quotes goes through base64.
  const line = script.includes("'")
    ? `printf %s ${Buffer.from(script, "utf8").toString("base64")} | base64 -d | /bin/sh\n`
    : `/bin/sh -c '${script}'\n`;
  return { line, mark };
}

function shellJoin(argv: string[]): string {
  return argv
    .map((word) => (/^[A-Za-z0-9_./:=@+-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`))
    .join(" ");
}

/** The `claude` or `codex` binary installed next to the ACP adapter, when the package is present. */
function bundledLogin(
  harness: "claude" | "codex",
  tail: string[],
): { command: string; args: string[] } | undefined {
  if (harness === "codex") {
    const acp = resolvePackage("@agentclientprotocol/codex-acp/package.json");
    const root = acp && packageDir(acp, "@openai/codex/package.json");
    const bin = root && path.join(root, "bin", "codex.js");
    if (!bin || !existsSync(bin)) return undefined;
    // In the app, execPath is the Electron helper, which runs a script only as Node.
    if (process.versions.electron)
      return { command: "/usr/bin/env", args: ["ELECTRON_RUN_AS_NODE=1", process.execPath, bin, ...tail] };
    return { command: process.execPath, args: [bin, ...tail] };
  }
  const acp = resolvePackage("@agentclientprotocol/claude-agent-acp/package.json");
  if (!acp) return undefined;
  // The SDK package does not export `./package.json`, so resolve the platform package directly.
  for (const name of claudePlatformPackages()) {
    const root = packageDir(acp, `${name}/package.json`);
    const bin = root && path.join(root, process.platform === "win32" ? "claude.exe" : "claude");
    if (bin && existsSync(bin)) return { command: bin, args: [...tail] };
  }
  return undefined;
}

function resolvePackage(spec: string): string | undefined {
  try {
    return import.meta.resolve(spec);
  } catch {
    return undefined;
  }
}

function packageDir(parentFile: string, spec: string): string | undefined {
  try {
    return path.dirname(createRequire(parentFile).resolve(spec));
  } catch {
    return undefined;
  }
}

/** Optional platform packages the Claude Agent SDK uses for its `claude` binary. glibc, then musl. */
function claudePlatformPackages(): string[] {
  const arch = process.arch === "arm64" || process.arch === "x64" ? process.arch : undefined;
  if (!arch) return [];
  if (process.platform === "darwin") return [`@anthropic-ai/claude-agent-sdk-darwin-${arch}`];
  if (process.platform === "win32") return [`@anthropic-ai/claude-agent-sdk-win32-${arch}`];
  if (process.platform === "linux") {
    return [
      `@anthropic-ai/claude-agent-sdk-linux-${arch}`,
      `@anthropic-ai/claude-agent-sdk-linux-${arch}-musl`,
    ];
  }
  return [];
}

/**
 * Spawn a login probe. Stderr is captured, not inherited, so a truncated key is not printed.
 * API keys are dropped from its environment: with one set, the CLI reports the key, not the subscription.
 */
export function runLoginCommand(
  command: string,
  args: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: Object.fromEntries(
        Object.entries(process.env).filter(([name]) => !Object.values(OMIT).flat().includes(name)),
      ),
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(1);
    }, 4000);
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", () => finish(127));
    child.on("close", (code) => finish(code ?? 1));
  });
}

/**
 * Credentials for one session start. `harness` is the roster field, not the member's name.
 * A plan login wins over a saved key and over a key in the shell. OpenRouter is never a plan:
 * that path always needs its own key.
 */
export function sessionAuth(
  harness: AgentHarness,
  spec: AgentSpec,
  logins: LoginStatus[],
  key: string | undefined,
): SessionAuth {
  const planId = HARNESS[harness].plan;
  const plan =
    planId !== undefined && logins.some((login) => login.harness === planId && login.state === "plan");
  if (planId && plan && spec.provider !== "openrouter") {
    return {
      env: harness === "codex" ? { DEFAULT_AUTH_REQUEST: AUTH_METHOD.plan } : {},
      omit: OMIT[planId],
      missing: false,
    };
  }
  const envName = keyEnvName({ ...spec, harness });
  if (!envName || !spec.provider) return { env: {}, omit: [], missing: false };
  if (!key) return { env: {}, omit: [], missing: true };
  return {
    env: {
      [envName]: key,
      ...(harness === "codex" ? { DEFAULT_AUTH_REQUEST: AUTH_METHOD.key } : {}),
    },
    omit: [],
    missing: false,
  };
}

/**
 * Provider settings plus plan-login credentials for one launch.
 * `launchAgent` is the caller, for the chat and the channel. `harness` is the roster member's field.
 */
export function prepareSessionEnv(input: {
  harness: AgentHarness;
  /** Roster name, used only in the missing-key error. */
  agent: string;
  spec: AgentSpec;
  model?: string;
  logins: LoginStatus[];
  key?: string;
}): { env: Record<string, string>; omit: string[] } {
  const model = input.model ?? input.spec.model;
  const spec = { ...input.spec, harness: input.harness, model };
  const settings = spec.provider ? providerEnv(spec, model, input.harness) : {};
  const auth = sessionAuth(input.harness, spec, input.logins, input.key);
  if (auth.missing) {
    const envVar = spec.provider ? PROVIDER_KEY_ENV[spec.provider] : undefined;
    const cli = input.harness === "codex" ? "codex login" : "claude";
    const signIn = spec.provider === "openrouter" ? "" : `. Or sign in with \`${cli}\``;
    throw new Error(
      `@${input.agent} needs an ${spec.provider} key: export ${envVar ?? "the provider API key"}, or save one with keys/set${signIn}`,
    );
  }
  return { env: { ...settings, ...auth.env }, omit: auth.omit };
}
