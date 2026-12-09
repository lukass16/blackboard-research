import type { McpServer } from "@agentclientprotocol/sdk";
import { grantOf, readAccess } from "./access.js";
import { guardSpend, launchAgent, traceSpend } from "./agents/launch.js";
import { buildMcpServers } from "./agents/mcp.js";
import { modeAllowsEdits } from "./agents/permission-policy.js";
import { Permissions } from "./agents/permissions.js";
import { type AgentSpec, registerAgents } from "./agents/registry.js";
import type { AgentSession } from "./agents/session.js";
import type { ContextProvider } from "./context/provider.js";
import { ContextRegistry } from "./context/registry.js";
import type { Keys } from "./models/keys.js";
import type { Spend } from "./models/spend.js";
import { applyProfile } from "./profiles/inject.js";
import { composedProfile } from "./profiles/store.js";
import { profileReminder } from "./profiles/traits.js";
import type { Project } from "./project.js";
import type { LoginStatus } from "./protocol.js";
import type { Trace } from "./trace.js";

/** A finished turn, for whoever records it. The agent layer does not know about questions. */
export type TurnEnd = {
  agent: string;
  sessionId: string;
  prompt: string;
  stopReason?: string;
  error?: string;
};

/** What the host folds into a session: the context providers, and the research tools. */
export type AgentHost = {
  // Every provider `lilac.toml [context]` may pick from. The default is all of them, in this order.
  providers?: ContextProvider[];
  // The tools for one agent. They are per agent so a tool call can say who made it.
  mcpServers?: (agent: string) => McpServer[];
  // Project and user MCP servers, with secrets filled in. Absent in tests that only set `mcpServers`.
  configuredMcp?: (agent: string) => McpServer[] | Promise<McpServer[]>;
  // Passed through on `session/new`, such as a spend cap for Claude.
  sessionMeta?: Record<string, unknown>;
  // Where an agent's provider key comes from. It reaches only that agent's process environment.
  keys?: Keys;
  // Official CLI subscription logins. When one is present, that agent's API key is left out.
  planLogins?: () => Promise<LoginStatus[]>;
  // OpenRouter spend, checked before a turn and traced after it.
  spend?: Spend;
};

/**
 * Routes commands to agents: `@name text` goes to that agent, plain text to the default agent.
 * Each name has its own process and ACP session. Every event is tagged with that name in the trace.
 * `onTurn` runs after the turn so the research tree can commit.
 */
export class Orchestrator {
  agents: Record<string, AgentSpec>;
  readonly permissions: Permissions;
  // One live session per agent. A failed start or prompt is dropped so the next command starts clean.
  private readonly sessions = new Map<string, Promise<AgentSession>>();
  // Profile text the process was launched with. A harness only reads it at start.
  private readonly launchedProfile = new Map<string, string>();
  // What each agent is shown, from which providers, within what budget.
  private readonly context: ContextRegistry;

  constructor(
    private readonly project: Project,
    private readonly trace: Trace,
    private readonly onTurn?: (turn: TurnEnd) => Promise<void>,
    private readonly host?: AgentHost,
    // Project Python for every session. Empty when the project has no pyproject.toml.
    private readonly sessionEnv: Record<string, string> = {},
  ) {
    this.agents = registerAgents(project.config.agents);
    this.permissions = new Permissions(trace, project);
    this.context = new ContextRegistry(host?.providers ?? [], project.config.context ?? {}, trace);
  }

  /** Pick up agents added to `lilac.toml` while the core runs. Live sessions are untouched. */
  reloadAgents() {
    this.agents = registerAgents(this.project.config.agents);
  }

  async close() {
    for (const pending of this.sessions.values()) {
      const session = await pending.catch(() => undefined);
      session?.close();
    }
    this.sessions.clear();
  }

  /** Cancel the open prompt, if this agent has a live session. An idle name does nothing. */
  async interrupt(agent: string) {
    const pending = this.sessions.get(agent);
    if (!pending) return;
    const session = await pending.catch(() => undefined);
    await session?.cancel();
  }

  /** The pane's answer to a permission prompt raised mid-turn. */
  respond(id: string, allow: boolean, always = false) {
    this.permissions.respond(id, allow, always);
  }

  /** ACP mode a live session accepted. Absent when that agent has no session, or the harness has no modes. */
  async liveMode(agent: string) {
    const pending = this.sessions.get(agent);
    if (!pending) return undefined;
    const session = await pending.catch(() => undefined);
    return session?.modeId();
  }

  /** Push a mode onto a live session. A session that has not started picks it up when it does. */
  async setSessionMode(agent: string, modeId: string) {
    const pending = this.sessions.get(agent);
    if (!pending) return;
    const session = await pending.catch(() => undefined);
    await session?.setMode(modeId);
  }

  /** Drop a live session so the next turn starts with the current access level. OpenCode has no set_mode. */
  async restartSession(agent: string) {
    const pending = this.sessions.get(agent);
    this.sessions.delete(agent);
    this.launchedProfile.delete(agent);
    if (!pending) return;
    const session = await pending.catch(() => undefined);
    session?.close();
  }

  async route(command: string) {
    const mention = command.match(/^@(\S+)\s*([\s\S]*)$/);
    await this.runTurn(mention?.[1] ?? Object.keys(this.agents)[0], mention?.[2] ?? command);
  }

  private async runTurn(agent: string, text: string) {
    this.trace.record({ agent, kind: "prompt", text });
    let session: AgentSession | undefined;
    // A commit failure after a successful prompt must not drop the session or commit twice.
    let prompted = false;
    let failure: string | undefined;
    // A turn refused by the budget leaves a live session alone: nothing about it failed.
    let refused = false;
    try {
      // A project at its spend cap stops here, before any tokens are bought.
      await guardSpend(this.agents[agent], this.host?.spend).catch((error) => {
        refused = true;
        throw error;
      });
      session = await this.ensureSession(agent);
      // Per-turn context: what the providers attach now (the map, once it has changed).
      const attached = await this.context.compose(agent, ["prompt"]);
      // The profile rides along every turn too: the system prompt alone fades in a long chat.
      const reminder = profileReminder(this.launchedProfile.get(agent) ?? "");
      const { stopReason } = await session.prompt(text, [
        ...attached.map((item) => ({ uri: item.uri ?? `lilac://context/${item.provider}`, text: item.text })),
        ...(reminder ? [{ uri: "lilac://context/profile", text: reminder }] : []),
      ]);
      prompted = true;
      this.trace.record({ agent, kind: "stop", stopReason });
      // Spend is best effort: a failed reading never fails a turn that already finished.
      await traceSpend(agent, this.agents[agent], this.host?.spend, this.trace);
      await this.onTurn?.({ agent, sessionId: session.id, prompt: text, stopReason });
    } catch (error) {
      failure = String(error);
      this.trace.record({ agent, kind: "error", message: failure });
      if (!prompted && !refused) {
        this.sessions.delete(agent);
        this.context.forget(agent);
        session?.close();
        if (session) {
          await this.onTurn?.({ agent, sessionId: session.id, prompt: text, error: failure }).catch(() => {});
        }
      }
    }
  }

  private async profileFor(agent: string): Promise<{ text: string; error?: string }> {
    try {
      return { text: await composedProfile(this.project.root, agent) };
    } catch (error) {
      return { text: "", error: error instanceof Error ? error.message : String(error) };
    }
  }

  private async ensureSession(agent: string) {
    const spec = this.agents[agent];
    if (!spec) throw new Error(`Unknown agent @${agent}`);
    const profile = await this.profileFor(agent);
    // The running process still has the old system prompt. Start another so this turn gets the edit.
    if (this.sessions.has(agent) && this.launchedProfile.get(agent) !== profile.text) {
      await this.restartSession(agent);
      this.context.forget(agent);
    }
    let session = this.sessions.get(agent);
    if (!session) {
      if (profile.error) this.trace.record({ agent, kind: "error", message: profile.error });
      session = this.start(agent, spec, profile.text);
      this.sessions.set(agent, session);
    }
    return session;
  }

  private async start(agent: string, spec: AgentSpec, profile: string) {
    this.launchedProfile.set(agent, profile);
    // Session-start context: rules for the system prompt, and skills linked where the agent reads them.
    const injected = await this.context.compose(agent, ["system", "native"]);
    const guidance = injected.filter((item) => item.placement === "system").map((item) => item.text);
    const skills = injected.find((item) => item.provider === "skills");
    const sessionMeta = {
      ...this.host?.sessionMeta,
      ...(guidance.length > 0 ? { systemPrompt: { append: guidance.join(" ") } } : {}),
    };
    // The chat still reads this event for its "Skills:" line, until it reads `context` events.
    if (skills) this.trace.record({ agent, kind: "skills", names: skills.meta?.names as string[] });
    // Rules stay in `sessionMeta`. The profile follows in the harness slot. A bad file was already skipped.
    const applied = applyProfile(spec.harness, profile, {
      meta: sessionMeta,
      env: spec.env,
    });
    // Plan login, the provider key, and CODEX_CONFIG. The channel starts sessions through this too.
    return launchAgent({
      name: agent,
      spec,
      cwd: this.project.root,
      env: this.sessionEnv,
      trace: this.trace,
      keys: this.host?.keys,
      planLogins: this.host?.planLogins,
      mode: this.permissions.modeFor(agent),
      level: this.permissions.level,
      writesAllowed: () => modeAllowsEdits(this.permissions.modeFor(agent)),
      // Full access may leave the project. Ask and Plan still cannot, because they do not edit.
      outsideAllowed: () =>
        this.permissions.level === "full" && modeAllowsEdits(this.permissions.modeFor(agent)),
      // Granted folders are readable on the next file request. The harness list is fixed at launch.
      access: () => grantOf(readAccess(this.project.config.access, this.project.root)),
      // Project and user MCP servers, then the host's (the research tools).
      // Without `configuredMcp`, tests still get stdio servers from lilac.toml. Secrets stay unresolved.
      mcpServers: [
        ...(await (this.host?.configuredMcp?.(agent) ??
          Promise.resolve(buildMcpServers(this.project.config.tools, agent, () => undefined).servers))),
        ...(this.host?.mcpServers?.(agent) ?? []),
      ],
      sessionMeta: applied.meta && Object.keys(applied.meta).length > 0 ? applied.meta : undefined,
      envOverrides: applied.env,
      onUpdate: (update) => {
        this.trace.record({ agent, kind: "update", update });
      },
      // Policy first: a read inside the project never becomes a card.
      onPermission: (request) => this.permissions.decide(agent, request),
    });
  }
}
