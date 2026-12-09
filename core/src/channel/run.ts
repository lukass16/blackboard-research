import type * as acp from "@agentclientprotocol/sdk";
import type { AccessGrant } from "../access.js";
import { guardSpend, launchAgent, traceSpend } from "../agents/launch.js";
import { memberSpec } from "../agents/member-spec.js";
import { modeAllowsEdits, type PermissionLevel, type PermissionMode } from "../agents/permission-policy.js";
import { permissionTitle } from "../agents/permissions.js";
import { type AgentConfig, echoAgent } from "../agents/registry.js";
import type { AgentSession } from "../agents/session.js";
import { attachmentContentBlocks, materializeAttachment } from "../attachments.js";
import type { Keys } from "../models/keys.js";
import type { Spend } from "../models/spend.js";
import { applyProfile } from "../profiles/inject.js";
import { composedProfile } from "../profiles/store.js";
import { profileReminder } from "../profiles/traits.js";
import type { LoginStatus, RosterMember } from "../protocol.js";
import type { Trace } from "../trace.js";
import type { ChannelTurn } from "./engine.js";
import type { Transcript, Transcripts } from "./transcripts.js";

/**
 * Claude keeps `systemPrompt.append` across compaction. Other harnesses ignore it.
 * The budget object is the same one the single-agent chat already passes.
 */
export function channelSessionMeta(
  base: Record<string, unknown> | undefined,
  rules: string | undefined,
): Record<string, unknown> | undefined {
  const append = rules?.trim();
  if (!append) return base && Object.keys(base).length > 0 ? base : undefined;
  return { ...base, systemPrompt: { append } };
}

/** The session map key. A thread's session is separate from the member's main-channel one. */
const sessionKey = (name: string, thread?: string) => `${name}\0${thread ?? ""}`;

/**
 * One ACP session per roster member and thread, in that member's cwd. Demo mode uses the echo agent
 * so a channel turn cannot spend money. Prompt and stop stay with the channel engine.
 * Rules also go on `systemPrompt.append` so a compaction cannot drop them.
 */
export function openChannelSessions(deps: {
  demo: boolean;
  trace: Trace;
  env: Record<string, string>;
  keys?: Keys;
  spend?: Spend;
  planLogins?: () => Promise<LoginStatus[]>;
  /** `[agents.*]` tables. A Codex member uses `[agents.codex]`, not the member's name. */
  agents?: Record<string, AgentConfig>;
  /** Shared rules. Appended to the Claude system prompt, not only the first user message. */
  readRules?: () => Promise<string | undefined>;
  /** Lab budget and any other session meta the chat path already uses. */
  sessionMeta?: Record<string, unknown>;
  /** Project root. Worker checkouts get a copy of staged attachments so the relative path resolves. */
  projectRoot?: string;
  mcpServers: (agent: string) => acp.McpServer[] | Promise<acp.McpServer[]>;
  onPermission: (
    agent: string,
    request: acp.RequestPermissionRequest,
  ) => Promise<acp.RequestPermissionOutcome>;
  /** This member's mode. Absent in tests that do not care which mode the session starts in. */
  modeFor?: (agent: string) => PermissionMode;
  /** Project access level. Read live so a restart after Full access picks up the harness bypass. */
  levelFor?: () => PermissionLevel;
  /** Extra read folders. The same grant as the chat. Read at launch, and again on each client read. */
  accessFor?: () => AccessGrant;
  /** Saved per-turn transcripts. Absent in the demo and in tests that do not read them. */
  transcripts?: Transcripts;
}) {
  const sessions = new Map<string, { key: string; pending: Promise<AgentSession> }>();
  // A member runs one turn at a time, so its streamed text is keyed by name alone.
  const chunks = new Map<string, string[]>();
  // The open transcript of each member's turn, keyed the same way: updates and stderr land in it.
  const recording = new Map<string, Transcript>();
  // Refused tools of the turn in flight. The session outlives the turn, so this is not closed over at launch.
  const refusals = new Map<string, string[]>();
  // Profile text the live process was started with. The harness reads it only at launch.
  const launched = new Map<string, string>();

  async function profileNow(name: string): Promise<{ text: string; error?: string }> {
    if (!deps.projectRoot) return { text: "" };
    try {
      return { text: await composedProfile(deps.projectRoot, name) };
    } catch (error) {
      return { text: "", error: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Live sessions whose key matches: every thread of one member, or every member of one thread. */
  const liveWhere = (match: (name: string, thread: string) => boolean) =>
    [...sessions].filter(([key]) => {
      const [name = "", thread = ""] = key.split("\0");
      return match(name, thread);
    });

  async function closeSessions(live: ReturnType<typeof liveWhere>) {
    for (const [key, entry] of live) {
      sessions.delete(key);
      launched.delete(key);
      const session = await entry.pending.catch(() => undefined);
      session?.close();
    }
  }

  /** Close every session of one member, the main channel's and each thread's. */
  const closeNamed = (name: string) => closeSessions(liveWhere((owner) => owner === name));

  /** A thread ended, so the sessions that worked in it end with it. */
  const closeThread = (thread: string) => closeSessions(liveWhere((_, owner) => owner === thread));

  async function run({ member, prompt, cwd, attachments = [], thread, queuedAt }: ChannelTurn) {
    const spec = deps.demo ? echoAgent : memberSpec(member, deps.agents);
    const key = launchKey(member);
    const profile = await profileNow(member.name);
    // The profile rides along every turn: the system prompt alone fades in a long thread.
    const reminder = profileReminder(profile.text);
    const context = reminder ? [{ uri: "lilac://context/profile", text: reminder }] : [];
    // Saved transcript of this turn, when Settings > Save agent transcripts is on.
    const transcript = deps.transcripts?.begin({
      agent: member.name,
      thread,
      harness: member.harness,
      provider: member.provider ?? spec.provider,
      model: member.model,
      effort: member.effort,
      cwd,
      queuedAt: queuedAt ?? Date.now(),
      prompt,
      context,
      attachments: attachments.map((file) => file.name),
    });
    if (transcript) {
      recording.set(member.name, transcript);
      deps.trace.record({ agent: member.name, kind: "transcript", file: transcript.file });
    }
    const id = sessionKey(member.name, thread);
    const spoken: string[] = [];
    const refused: string[] = [];
    let session: AgentSession | undefined;
    let prompted = false;
    let stopReason: string | undefined;
    try {
      // Same spend check as a chat turn. A missing provider is not metered.
      await guardSpend(spec, deps.spend);
      let live = sessions.get(id);
      // A model change or a saved profile needs a new process. The old one keeps the instructions it started with.
      if (live && (live.key !== key || launched.get(id) !== profile.text)) {
        await closeSessions(liveWhere((name, owner) => name === member.name && owner === (thread ?? "")));
        live = undefined;
      }
      const spawned = !live;
      if (!live) {
        transcript?.phase("spawn");
        const rules = await deps.readRules?.();
        // A bad profile is skipped. The shared rules still go out.
        if (profile.error) {
          deps.trace.record({ agent: member.name, kind: "error", message: profile.error });
        }
        const applied = applyProfile(member.harness, profile.text, {
          meta: channelSessionMeta(deps.sessionMeta, rules),
          env: spec.env,
        });
        const pending = launchAgent({
          name: member.name,
          spec,
          // Echo has no CLI login. A real member passes its harness, not its name.
          harness: deps.demo ? undefined : member.harness,
          cwd,
          env: deps.env,
          trace: deps.trace,
          keys: deps.keys,
          planLogins: deps.planLogins,
          sessionMeta: applied.meta,
          envOverrides: applied.env,
          mcpServers: await deps.mcpServers(member.name),
          onUpdate: (update) => {
            deps.trace.record({ agent: member.name, kind: "update", update });
            recording.get(member.name)?.update(update);
            if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text")
              chunks.get(member.name)?.push(update.content.text);
          },
          onStderr: (text) => recording.get(member.name)?.stderr(text),
          onMcp: (server) => recording.get(member.name)?.mcp(server),
          onPermission: async (request) => {
            const outcome = await deps.onPermission(member.name, request);
            const title = permissionTitle(request.toolCall);
            recording.get(member.name)?.permission(title, permissionVerdict(request, outcome));
            // A refused tool ends the useful work. The narration is not a report.
            if (!member.coordinator && permissionRefused(request, outcome))
              refusals.get(member.name)?.push(title);
            return outcome;
          },
          mode: deps.modeFor?.(member.name),
          level: deps.levelFor?.(),
          writesAllowed: deps.modeFor
            ? () => modeAllowsEdits(deps.modeFor?.(member.name) ?? "ask")
            : undefined,
          outsideAllowed:
            deps.modeFor && deps.levelFor
              ? () => deps.levelFor?.() === "full" && modeAllowsEdits(deps.modeFor?.(member.name) ?? "ask")
              : undefined,
          access: deps.accessFor,
        }).catch((error: unknown) => {
          sessions.delete(id);
          throw error;
        });
        launched.set(id, profile.text);
        sessions.set(id, { key, pending });
        live = { key, pending };
      }
      session = await live.pending;
      if (spawned) transcript?.phase("ready");
      // The model that really runs this turn, as the harness reports it.
      deps.trace.record({
        agent: member.name,
        kind: "model",
        model: session.currentModel,
        effort: session.currentEffort ?? member.effort,
      });
      chunks.set(member.name, spoken);
      refusals.set(member.name, refused);
      const root = deps.projectRoot;
      if (root) {
        for (const file of attachments) await materializeAttachment(root, cwd, file);
      }
      const blocks = root ? await attachmentContentBlocks(root, cwd, attachments) : [];
      transcript?.phase("prompt");
      ({ stopReason } = await session.prompt(prompt, context, blocks));
      prompted = true;
      await traceSpend(member.name, spec, deps.spend, deps.trace);
      if (!member.coordinator && refused.length > 0)
        return `blocked: ${refused.map((title) => `${title} refused`).join("; ")}`;
      return spoken.join("");
    } catch (error) {
      // A dead adapter must not stay cached. The next turn starts a fresh session.
      if (session && !prompted) {
        sessions.delete(id);
        session.close();
      }
      transcript?.end({ error: error instanceof Error ? error.message : String(error) });
      throw error;
    } finally {
      chunks.delete(member.name);
      transcript?.end({ stopReason });
      recording.delete(member.name);
      refusals.delete(member.name);
    }
  }

  /** ACP mode the member's main-channel session accepted. Absent when that member has not started. */
  async function liveMode(agent: string) {
    const live = sessions.get(sessionKey(agent));
    if (!live) return undefined;
    const session = await live.pending.catch(() => undefined);
    return session?.modeId();
  }

  /** Mid-conversation, for every session of the member. No session yet means the next `run` starts in the saved mode. */
  async function setMode(agent: string, modeId: string) {
    for (const [, live] of liveWhere((name) => name === agent)) {
      const session = await live.pending.catch(() => undefined);
      await session?.setMode(modeId);
    }
  }

  async function close() {
    await closeSessions(liveWhere(() => true));
  }

  /**
   * Cancel the turn in flight. A member runs one turn at a time, so at most one session is busy. `thread` limits
   * it to that thread. `reason` is what the saved transcript records as the exit; a plain stop is `stopped`.
   */
  async function interrupt(agent: string, thread?: string, reason?: "timeout") {
    if (reason) recording.get(agent)?.expect(reason);
    for (const [, live] of liveWhere(
      (name, owner) => name === agent && (thread === undefined || owner === thread),
    )) {
      const session = await live.pending.catch(() => undefined);
      await session?.cancel();
    }
  }

  return { run, close, setMode, interrupt, drop: closeNamed, closeThread, liveMode };
}

/** A selected reject, or a cancel when the policy had nothing to approve. An allow is not this. */
function permissionRefused(
  request: acp.RequestPermissionRequest,
  outcome: acp.RequestPermissionOutcome,
): boolean {
  if (outcome.outcome === "cancelled") return true;
  if (outcome.outcome !== "selected") return false;
  const kind = request.options.find((option) => option.optionId === outcome.optionId)?.kind;
  return kind === "reject_once" || kind === "reject_always";
}

/** Identity of the process. A model change must not reuse the previous session. */
function launchKey(member: RosterMember) {
  return [member.harness, member.provider ?? "", member.model ?? "", member.effort ?? ""].join("\0");
}

/** Allow, deny, or cancelled, including a verdict the policy made without asking. */
function permissionVerdict(
  request: acp.RequestPermissionRequest,
  outcome: acp.RequestPermissionOutcome,
): "allow" | "deny" | "cancelled" {
  if (outcome.outcome !== "selected") return "cancelled";
  const kind = request.options.find((option) => option.optionId === outcome.optionId)?.kind;
  if (kind === "allow_once" || kind === "allow_always") return "allow";
  return "deny";
}
