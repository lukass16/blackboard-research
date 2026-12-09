import { fileURLToPath } from "node:url";
import { type AgentHarness, HARNESS, providerEnv, resolveHarness } from "./providers.js";

/** How to launch an ACP agent: a command that speaks ACP over stdio. */
export type AgentSpec = {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  // The gateway this agent's model is reached through, such as `openrouter`. Its key is added at launch.
  provider?: string;
  /** Model id baked into `env` at launch. Kept so a later launch can rebuild those settings. */
  model?: string;
  /**
   * Roster harness (`claude-code`, `codex`, `opencode`). A member named Theory with
   * `harness = "codex"` carries `codex` here. Absent on the echo agent.
   */
  harness?: AgentHarness;
};

/** An `[agents.name]` table. `command` may be left out for the agents lilac ships with. */
export type AgentConfig = Partial<AgentSpec> & { model?: string };

// What the shipped agents launch when the table names no command. Same binaries as `commandForHarness`.
const DEFAULT_COMMANDS: Record<string, Pick<AgentSpec, "command" | "args">> = {
  opencode: HARNESS.opencode,
  claude: HARNESS["claude-code"],
  // The Codex ACP adapter. It starts the Codex app server, which reads `codex login`.
  codex: HARNESS.codex,
};

/** The ACP command for a roster harness. Codex is `codex-acp`, not `codex acp`. */
export function commandForHarness(harness: AgentHarness): Pick<AgentSpec, "command" | "args"> {
  return HARNESS[harness];
}

// Dev runs the TypeScript source through tsx. A built core runs the compiled file.
const echoScript = fileURLToPath(import.meta.resolve("./echo-agent.js"));
const tsx = fileURLToPath(new URL("../../node_modules/tsx/dist/cli.mjs", import.meta.url));
export const echoAgent: AgentSpec = {
  command: process.execPath,
  args: echoScript.endsWith(".ts") ? [tsx, echoScript] : [echoScript],
  env: { ELECTRON_RUN_AS_NODE: "1" },
};

/** Launchable agents by name: `lilac.toml` first (the first is the default), then `echo`. */
export function registerAgents(projectAgents: Record<string, AgentConfig> = {}): Record<string, AgentSpec> {
  const agents = Object.entries(projectAgents).map(
    ([name, { model, harness, ...config }]): [string, AgentSpec] => {
      const command = config.command ?? DEFAULT_COMMANDS[name]?.command;
      if (!command) throw new Error(`[agents.${name}] needs a command`);
      // Explicit `harness` wins over the table name, so Theory can be Codex.
      const resolved = resolveHarness(name, harness);
      const spec = {
        ...(config.command ? {} : DEFAULT_COMMANDS[name]),
        ...config,
        command,
        model,
        harness: resolved,
      };
      // `provider` and `model` expand into that agent's own settings. An explicit `env` entry still wins.
      return [name, { ...spec, env: { ...providerEnv(spec, model, resolved), ...spec.env } }];
    },
  );
  return { ...Object.fromEntries(agents), echo: echoAgent };
}
