import { access } from "node:fs/promises";
import path from "node:path";
import { attachmentPromptBlock } from "../attachment-prompt.js";
import { estimateTokens } from "../context/provider.js";
import type { AgentMemory } from "../memory/store.js";
import type {
  ChannelAttachment,
  ChannelEvent,
  ChannelKind,
  ChannelMessage,
  ChannelTopology,
  RosterMember,
} from "../protocol.js";
import { HOP_CAP, THREAD_HOP_CAP, type ThreadWorkflowRequest, type Verdict } from "../protocol.js";
import { type SteRules, stePromptBlock } from "../ste/rules.js";
import { checkCode } from "../tasks/code.js";
import { taskCodes } from "../tasks/refs.js";
import type { Trace } from "../trace.js";
import { renameChannelMessages } from "./edit-agent.js";
import { splitMentions } from "./mentions.js";
import {
  type ChannelThread,
  foldThreads,
  newThreadId,
  parseThreadDirectives,
  referencedThreads,
  tagThreadLines,
  threadDetails,
  threadStub,
} from "./threads.js";
import {
  addressLine,
  CENTRAL_TOPOLOGY,
  normalizeTopology,
  reaches,
  recipients,
  topologyKey,
} from "./topology.js";
import {
  endsLoop,
  type LoopWorkflow,
  loopRounds,
  makeLoop,
  makeSweep,
  nextInSweep,
  type SweepWorkflow,
  sameModel,
  workflowState,
} from "./workflow.js";

// A restarted session has an empty model context. The tail rebuilds the live thread; the summary, tasks and memory hold the rest.
const REPLAY_CAP = 40;

/**
 * How long `ask_agent` holds the caller's tool call open. Codex and OpenCode cut MCP calls at 60 s,
 * so a slower answer is returned later as the caller's next message instead.
 */
export const ASK_WAIT_MS = 50_000;

/** One turn the engine asks a harness to run. Later turns carry only messages not sent yet. */
export type ChannelTurn = {
  member: RosterMember;
  prompt: string;
  cwd: string;
  /** Staged files for this turn. The runner turns images and PDFs into ACP blocks. */
  attachments?: ChannelAttachment[];
  /** The thread this turn works in. Each thread is its own session, separate from the main channel's. */
  thread?: string;
  /** When the turn was queued on the member's lane. The saved transcript reports the wait. */
  queuedAt?: number;
};

export type ChannelDeps = {
  roster: RosterMember[];
  trace: Trace;
  /** The project summary (`.lilac/summary.md`). Sent on a session's first prompt and whenever it changes. */
  readSummary: () => Promise<string>;
  /** Details of the tasks named by these `$codes`, as a prompt block. Unknown codes are plain text. */
  taskContext?: (codes: string[]) => string | undefined;
  /**
   * A thread opens on this Task: it must exist and have an accepted brief, or this throws. Puts the
   * participants on the Task, and returns its code.
   */
  beginTask?: (code: string, participants: readonly string[]) => string;
  /** A workflow's verdict on the Task's report, saved next to it. */
  saveReview?: (review: {
    code: string;
    role: "check" | "critic";
    by: string;
    model?: string;
    verdict: Verdict;
    text: string;
  }) => Promise<unknown>;
  /** Why the checker may not approve this Task's report yet (a hard check fails), or nothing. */
  blockApproval?: (code: string, checker: string) => Promise<string | undefined>;
  /**
   * What a Task has used. A turn in a thread on a Task is measured, and a workflow thread whose Task is at its
   * limit pauses before its next turn and waits for a person's Continue.
   */
  cost?: {
    /** Why the Task may not take another turn, or nothing. */
    reached: (task: string) => string | undefined;
    begin: () => Promise<void>;
    finish: (task: string, turn: { tokens: number; ms: number }) => Promise<void>;
    /** A person's Continue: the same amount again. */
    grant: (task: string) => Promise<void>;
  };
  /** The tasks this member is on, as a prompt block. Sent on its first turn and whenever the text changes. */
  ownTasks?: (member: string) => Promise<string | undefined> | string | undefined;
  /** Shared rules body. Included in a member's first prompt. A missing file means identity and summary only. */
  readRules?: () => Promise<string | undefined>;
  /** The agent's own memory, notepad and topic index, kept by the agent and by Dream. Sent on a session's first prompt. */
  readMemory?: (agent: string) => Promise<AgentMemory>;
  /** The agent's notes for one thread. Sent inside that thread's session only. */
  readThreadNotes?: (agent: string, thread: string) => Promise<string>;
  /**
   * ASD-STE100 for this member. Not part of the composed profile, so the switch does not restart
   * the process. A change is sent on the next turn, the same way an edited rules file is.
   */
  steRules?: (member: RosterMember) => Promise<SteRules>;
  /**
   * Composed profile. A change drops what this member already saw, so the next turn is a fresh
   * intro for the new process. Empty when the file is missing or invalid.
   */
  profileText?: (agent: string) => Promise<string>;
  /**
   * Absolute paths of the shared rules and profile directory.
   * A worker's worktree has its own stale copies.
   */
  files?: { rules: string; profileDir?: string };
  /**
   * Whether this machine runs the member's turns. An agent placed on another machine is not run here: its
   * line is recorded and synced, and the machine it lives on runs it. Absent means every agent runs here.
   */
  runsHere?: (agent: string) => boolean;
  /**
   * Around a turn, so work made on another machine travels (branch travel): `before` runs ahead of the prompt,
   * `after` once the turn succeeded and before its reply is routed. Each may return a notice for the user;
   * a throw is shown the same way and never fails the turn.
   */
  turnHooks?: {
    before: (member: RosterMember) => Promise<string | undefined>;
    after: (member: RosterMember) => Promise<string | undefined>;
  };
  /** Coordinator: the project root. Worker: that agent's worktree. */
  cwd: (member: RosterMember) => Promise<string>;
  /**
   * Run the turn. Do not record `prompt` or `stop`; the engine records those around `delegate`
   * so the agent tree can hang the callee under the caller.
   */
  run: (turn: ChannelTurn) => Promise<string>;
  emit: (event: ChannelEvent) => void;
  /** A thread closed. Its sessions end with it. */
  onThreadClosed?: (thread: string) => void;
  /** Append-only transcript. Lines loaded at startup are not written again. */
  persist?: (message: ChannelMessage) => Promise<void>;
  /**
   * Who may @ whom. Absent is the star: a worker reaches only the coordinator.
   * `setTopology` swaps it. The next turn of each member repeats the intro, the same way a profile change does.
   */
  topology?: ChannelTopology;
  /** Transcript already on disk, oldest first. Ids continue after the highest numeric id. */
  opened?: ChannelMessage[];
  now?: () => number;
  /** Override of `ASK_WAIT_MS`, for tests. */
  askWaitMs?: number;
};

type Delivery = { to: string; kind: ChannelKind; text: string; doneWhen?: string; audience?: string[] };

/**
 * What one agent session has been given. A session is one live harness process, so this is the unit
 * that says what its model context already holds. Later turns send only what is new or changed.
 */
type SessionState = {
  // False until the first prompt succeeds. A fresh session gets the intro and a replay of earlier lines.
  introduced: boolean;
  // Message ids already placed in the session. A later turn sends only the rest.
  shown: Set<string>;
  // Text last sent for each block. A different text is sent again on the next turn.
  sent: Partial<
    Record<
      | "profile"
      | "rules"
      | "ste"
      | "summary"
      | "ownTasks"
      | "memory"
      | "notepad"
      | "threadNotes"
      | "topology",
      string
    >
  >;
  // How many lines of the log a dream pruned. Those lines never reach a later session. A position, not an id, so ids stay opaque.
  prunedCount: number;
};

/** Which session a line is placed in. A thread's open and close lines are stubs for the main channel. */
const sessionThread = (message: ChannelMessage) => (message.kind === "thread" ? undefined : message.thread);

const newSession = (): SessionState => ({ introduced: false, shown: new Set(), sent: {}, prunedCount: 0 });

/** Drop what the session's old process saw, so its next prompt is a fresh intro. The prune cursor stays. */
function resetSession(state: SessionState) {
  state.introduced = false;
  state.shown = new Set();
  state.sent = {};
}

/** Who opened the turn. A worker's plain reply goes back to that party. */
type TurnOrigin = "user" | "coordinator";

type Job = {
  message: ChannelMessage;
  generation: number;
  preprompted: boolean;
  /**
   * Who a worker answers. `"user"` when the user addressed them. `"coordinator"` when the
   * coordinator delegated. A coordinator turn stores `"user"` and does not read the field.
   */
  origin: TurnOrigin;
  /** Members whose `ask_agent` call this turn answers. Their reply goes back to them, not through mentions. */
  askers?: Asker[];
  /** Set when the job joins its lane. */
  queuedAt?: number;
};

/**
 * One `ask_agent` call. `settle` returns the tool result and is cleared once the call has returned,
 * so a later answer becomes the caller's next turn. `generation`, `origin`, and `thread` are the caller's turn.
 */
type Asker = {
  name: string;
  to: string;
  generation: number;
  origin: TurnOrigin;
  thread?: string;
  settle?: (answer: string) => void;
};

/**
 * The project channel. One transcript, a lane per agent, and a hop count per user message.
 * Mentions route; a busy agent holds its lane until the current turn finishes.
 */
export class Channel {
  private readonly messages: ChannelMessage[] = [];
  private readonly lanes = new Map<string, Job[]>();
  private readonly active = new Set<string>();
  // Agents whose trace turn is open. A `delegate` only parents a callee while the caller is in here.
  private readonly open = new Set<string>();
  // Agent-to-agent messages counted per budget: a user message's generation, or `thread:<id>` for a thread.
  private readonly hops = new Map<number | string, number>();
  private readonly capped = new Set<number | string>();
  // A loop critic's verdict for the turn it is running. The reply that ends the turn is routed by it.
  private readonly verdicts = new Map<string, { decision: Verdict; feedback?: string }>();
  // Agents that have a real queue. The 0 event is only the clear after one of these.
  private readonly queued = new Set<string>();
  private readonly waiters: Array<() => void> = [];
  // The job each member is running. An ask made from inside it inherits its hop budget.
  private readonly current = new Map<string, Job>();
  // Tool calls still blocked on an answer. Asking someone in this chain back would deadlock.
  private readonly asking = new Set<Asker>();
  // One entry per (agent, thread). The session with no thread is the main channel.
  private readonly sessions = new Map<string, SessionState>();
  // Agents mid-dream: busy, but not a lane turn.
  private readonly dreaming = new Set<string>();
  // Agents on another machine that were sent a line and have not answered, with the user message that asked.
  // The coordinator counts them as still working until a line from them arrives.
  private readonly away = new Map<string, number>();
  private topology: ChannelTopology;
  private topologyKey: string;
  // Ids loaded from disk. A fresh process would otherwise resend the whole transcript.
  private readonly replayed = new Set<string>();
  // Every id in the log, so a line written elsewhere is imported once.
  private readonly known = new Set<string>();
  private seq = 0;
  // Set while the chat is synced: new ids read `<tag>.<n>`, so two machines never mint the same id.
  private machineTag?: string;
  private generation = 0;
  private scheduled = 0;
  // Disk writes finish before `settled`, so a restart cannot miss a line a caller already observed.
  private writing: Promise<void> = Promise.resolve();
  private writeError: unknown;

  constructor(private readonly deps: ChannelDeps) {
    this.topology = normalizeTopology(deps.topology ?? CENTRAL_TOPOLOGY);
    this.topologyKey = topologyKey(this.topology);
    for (const message of deps.opened ?? []) {
      this.messages.push({ ...message });
      this.replayed.add(message.id);
      this.track(message);
    }
  }

  /** Remember an id, and keep the counter for new ids above any numeric or own-tagged one in the log. */
  private track(message: ChannelMessage) {
    this.known.add(message.id);
    const prefix = `${this.machineTag}.`;
    const id = Number(
      this.machineTag && message.id.startsWith(prefix) ? message.id.slice(prefix.length) : message.id,
    );
    if (Number.isInteger(id) && id > this.seq) this.seq = id;
  }

  /** From now on new ids carry this machine's tag. The counter resumes above this tag's lines already in the log. */
  setMachineTag(tag: string | undefined) {
    this.machineTag = tag;
    for (const message of this.messages) this.track(message);
  }

  roster(): RosterMember[] {
    return this.deps.roster.map((member) => ({ ...member }));
  }

  /** The layout the router is enforcing. */
  layout(): ChannelTopology {
    return { mode: this.topology.mode, links: this.topology.links.map((link) => ({ ...link })) };
  }

  /**
   * Swap who may @ whom. Does not interrupt a turn already running.
   * The next turn sees a fresh intro, because `execute` compares `topologyKey`.
   */
  setTopology(next: ChannelTopology) {
    this.topology = normalizeTopology(next);
    this.topologyKey = topologyKey(this.topology);
  }

  /**
   * A user message still has work, or nobody has answered it yet.
   * A daily dream waits: it would end the session and look like a reply.
   */
  userRequestOpen(): boolean {
    if (this.scheduled > 0 || this.away.size > 0) return true;
    let lastUser = -1;
    for (let index = 0; index < this.messages.length; index++)
      if (this.messages[index]?.from === "user") lastUser = index;
    if (lastUser < 0) return false;
    return !this.messages
      .slice(lastUser + 1)
      .some((message) => message.to === "user" && (message.kind === "say" || message.kind === "question"));
  }

  /** True while a turn is queued or running. An edit waits, so a rename cannot split the lane. */
  busy(name: string): boolean {
    const key = name.toLowerCase();
    const member = this.deps.roster.find((item) => item.name.toLowerCase() === key);
    const id = member?.name ?? name;
    return (
      this.active.has(id) ||
      this.open.has(id) ||
      this.dreaming.has(id) ||
      (this.lanes.get(id)?.length ?? 0) > 0
    );
  }

  /** Hold a member for a dream: `busy` is true until the returned release runs. Undefined when already busy. */
  holdForDream(name: string): (() => void) | undefined {
    const id = this.find(name)?.name ?? name;
    if (this.busy(id)) return undefined;
    this.dreaming.add(id);
    return () => this.dreaming.delete(id);
  }

  /** What this member's live session was given: the texts last sent, and the messages it has seen. */
  contextOf(name: string) {
    const id = this.find(name)?.name ?? name;
    const session = this.session(id);
    return {
      live: session.introduced,
      profile: session.sent.profile ?? "",
      rules: session.sent.rules ?? "",
      style: session.sent.ste ?? "",
      summary: session.sent.summary ?? "",
      tasks: session.sent.ownTasks ?? "",
      memory: session.sent.memory ?? "",
      notepad: session.sent.notepad ?? "",
      // Notes of the threads this agent has open sessions in; a closed thread's session is gone.
      threadNotes: [...this.sessions]
        .filter(([key]) => key.startsWith(`${id}\0`) && !key.endsWith("\0"))
        .map(([, state]) => state.sent.threadNotes ?? "")
        .join("\n"),
      // Own replies are in the session though they are never "sent" to it.
      messages: this.messages
        .slice(session.prunedCount)
        .filter((message) => session.shown.has(message.id) || (message.from === id && session.introduced)),
    };
  }

  /** The state of one agent's session, made on first use. A thread's lines live in its own session. */
  private session(agent: string, thread?: string): SessionState {
    const key = `${agent}\0${thread ?? ""}`;
    let state = this.sessions.get(key);
    if (!state) {
      state = newSession();
      this.sessions.set(key, state);
    }
    return state;
  }

  /**
   * After a dream: the next launch is a fresh intro, and every line up to now is skipped,
   * so the new session starts from memory instead of replaying the old conversation.
   */
  pruneContext(name: string) {
    const member = this.find(name);
    if (!member) throw new Error(`No agent ${name}`);
    this.forget(member.name);
    this.session(member.name).prunedCount = this.messages.length;
  }

  /**
   * Swap one member. `fresh` drops what the old process already saw, so the next launch gets the intro.
   * A rename moves lanes and rewrites `@` mentions already in memory. The log is the caller's write.
   */
  retarget(from: string, member: RosterMember, fresh: boolean) {
    const index = this.deps.roster.findIndex((item) => item.name.toLowerCase() === from.toLowerCase());
    if (index < 0) throw new Error(`No agent ${from}`);
    const previous = this.deps.roster[index]?.name ?? from;
    if (previous !== member.name) {
      this.rekey(previous, member.name);
      const rewritten = renameChannelMessages(this.messages, previous, member.name);
      this.messages.splice(0, this.messages.length, ...rewritten);
    }
    this.deps.roster[index] = { ...member };
    if (fresh) this.forget(member.name);
  }

  /** Drop everything this member's old processes saw. */
  private forget(name: string) {
    for (const [key, state] of this.sessions) if (key.startsWith(`${name}\0`)) resetSession(state);
  }

  /** A coordinator line to the user that carries a proposal. The chat paints its confirm card under it. */
  announceProposal(from: string, text: string, proposal: string, thread?: string) {
    this.append({ from, to: "user", kind: "say", text, proposal, ...(thread ? { thread } : {}) });
  }

  /** The thread a note is for: the one named, else the caller's open turn. Only a participant has notes there. */
  threadForNotes(name: string, id?: string) {
    const wanted = (id ?? this.turnThread(name))?.replace(/^#/, "");
    if (!wanted) throw new Error("You are not in a thread. Name the thread in `name`.");
    const thread = foldThreads(this.messages).find((item) => item.id === wanted);
    if (!thread?.participants.includes(this.find(name)?.name ?? name))
      throw new Error(`You are not in a thread named ${wanted}.`);
    return thread.id;
  }

  /** The agent just saved its own note for a thread, so its session already holds that text. */
  noteSaved(name: string, thread: string, text: string) {
    this.session(this.find(name)?.name ?? name, thread).sent.threadNotes = text.trim();
  }

  /** A member's line to the user that shows a graph. The chat paints its timeline under the line. */
  announceGraph(from: string, text: string, graph: NonNullable<ChannelMessage["graph"]>, thread?: string) {
    this.append({ from, to: "user", kind: "say", text, graph, ...(thread ? { thread } : {}) });
  }

  /** A member's line to the user that shows a widget. The chat paints its live card under the line. */
  announceWidget(from: string, text: string, id: string, thread?: string) {
    this.append({ from, to: "user", kind: "say", text, widget: { id }, ...(thread ? { thread } : {}) });
  }

  /** The thread a member's running turn belongs to, if any. */
  turnThread(name: string): string | undefined {
    return this.current.get(name)?.message.thread;
  }

  /** Swap the whole roster after a create or a remove. Names that left drop their intro, so a later add starts clean. */
  replaceRoster(next: readonly RosterMember[]) {
    const stay = new Set(next.map((member) => member.name));
    for (const member of this.deps.roster) {
      if (stay.has(member.name)) continue;
      this.lanes.delete(member.name);
      this.forget(member.name);
    }
    this.deps.roster.splice(0, this.deps.roster.length, ...next.map((member) => ({ ...member })));
  }

  private rekey(from: string, to: string) {
    const move = <T>(map: Map<string, T>) => {
      const value = map.get(from);
      if (value === undefined) return;
      map.set(to, value);
      map.delete(from);
    };
    move(this.lanes);
    for (const [key, state] of [...this.sessions]) {
      const [agent, thread] = key.split("\0");
      if (agent !== from) continue;
      this.sessions.delete(key);
      this.sessions.set(`${to}\0${thread}`, state);
    }
    for (const set of [this.active, this.open, this.queued]) {
      if (!set.has(from)) continue;
      set.delete(from);
      set.add(to);
    }
  }

  /**
   * Add lines written on another machine: skip ids already in the log, save and show the rest.
   * They are history. No turn starts, so the machine that owns the addressee runs it. Safe to repeat.
   */
  importLines(lines: readonly ChannelMessage[]): ChannelMessage[] {
    const added: ChannelMessage[] = [];
    for (const line of lines) {
      if (this.known.has(line.id)) continue;
      this.away.delete(line.from);
      const message = { ...line };
      this.track(message);
      this.record(message);
      added.push(message);
    }
    return added;
  }

  /**
   * Run lines other machines wrote for agents that run here: a person typed at another machine, or an agent
   * placed there answered. Each is a request of its own with the hop count it arrived with. The caller
   * takes care that a line is handed over once. A line for an agent that is not here or not on the roster is skipped.
   */
  runImported(lines: readonly ChannelMessage[]) {
    for (const message of lines) {
      const member = this.find(message.to);
      if (!member || this.deps.runsHere?.(member.name) === false) continue;
      const generation = ++this.generation;
      this.hops.set(generation, message.hops ?? 0);
      if (message.from === "user") {
        this.enqueue({ message, generation, preprompted: false, origin: "user" });
        continue;
      }
      const sender = this.find(message.from);
      // A line from one worker to another is an ask: the reply goes back to the asker as its next turn.
      // The lead's lines and reports to the lead take the usual paths.
      const asker: Asker | undefined =
        sender && !sender.coordinator && !member.coordinator
          ? { name: sender.name, to: member.name, generation, origin: "coordinator", thread: message.thread }
          : undefined;
      this.enqueue({
        message,
        generation,
        preprompted: false,
        origin: "coordinator",
        ...(asker ? { askers: [asker] } : {}),
      });
    }
  }

  history(): ChannelMessage[] {
    return this.messages.map((message) => ({ ...message }));
  }

  /** Resolves when every routed turn has finished, and those turns' transcript lines are on disk. */
  settled(): Promise<void> {
    const idle =
      this.scheduled === 0 ? Promise.resolve() : new Promise<void>((resolve) => this.waiters.push(resolve));
    return idle
      .then(() => this.writing)
      .then(() => {
        if (this.writeError) throw this.writeError;
      });
  }

  /**
   * Accept a user message and route it. Returns once it is queued, not once agents finish.
   * Attachments are already staged. Each addressed member gets them on their first line.
   * `inThread` posts inside that open thread instead of the main channel.
   */
  send(input: string, attachments: ChannelAttachment[] = [], inThread?: string): { id: string } {
    const generation = ++this.generation;
    if (inThread !== undefined) return this.postInThread(inThread, input, attachments, generation);
    // `thread-done:` closes the user's latest open thread. `thread: topic` opens one for the `@` lines.
    const closed = this.closeLatestThread("user", input);
    if (closed) return { id: closed.id };
    const opened = this.openThread("user", input);
    const text = opened?.rest ?? input;
    const thread = opened ? { thread: opened.id } : {};
    const split = this.mentions(text);
    const routed = this.deliveries("user", text);
    const spoken = text.trim() || (attachments.length > 0 ? "Attached files" : "");
    // A line-start @ is the whole address list. Unknown names do not fall back to the coordinator.
    const addressed =
      split.mentions.length > 0
        ? routed.deliveries
        : [{ to: this.coordinator.name, kind: "say" as const, text: spoken }];
    const messages: ChannelMessage[] = [];
    const files = attachments.length > 0 ? attachments : undefined;
    const given = new Set<string>();
    const forMember = (name: string) => {
      if (!files || given.has(name)) return undefined;
      given.add(name);
      return files;
    };
    // Words before the first @ are for the coordinator. They are not part of a worker's task.
    if (split.preamble && routed.deliveries.length > 0)
      messages.push(
        this.append({
          from: "user",
          to: this.coordinator.name,
          kind: "say",
          text: split.preamble,
          attachments: forMember(this.coordinator.name),
        }),
      );
    for (const delivery of addressed)
      messages.push(
        this.append({ from: "user", ...delivery, attachments: forMember(delivery.to), ...thread }),
      );
    const workers = messages.filter((message) => message.to !== this.coordinator.name);
    const runsCoordinator = messages.some((message) => message.to === this.coordinator.name);
    // True when this send opened the coordinator's trace turn and a real coordinator run will close it.
    const holdCoordinator = workers.length > 0 && this.delegateWorkers(text.trim(), workers, runsCoordinator);
    this.enqueueEach(messages, generation, holdCoordinator);
    const note = this.noteUnknown(routed.unknown);
    this.noteBare(routed.bare);
    const first = messages[0] ?? note;
    if (!first) throw new Error("channel send produced no line");
    return { id: first.id };
  }

  /**
   * A user line inside an open thread. `@` names only its participants, and no `@` speaks to all of them.
   * Their plain replies come back to the user inside the thread. `thread-done:` closes it, whoever opened it.
   */
  private postInThread(id: string, input: string, attachments: ChannelAttachment[], generation: number) {
    const thread = foldThreads(this.messages).find((item) => item.id === id.replace(/^#/, ""));
    if (!thread) throw new Error(`No thread ${id}`);
    if (thread.status === "closed") throw new Error(`Thread ${thread.id} is closed`);
    const { close } = parseThreadDirectives(input);
    if (close !== undefined) return { id: this.closeThread(thread, "user", close).id };
    // The user's line starts a fresh budget for the thread's agent-to-agent messages.
    this.hops.delete(`thread:${thread.id}`);
    this.capped.delete(`thread:${thread.id}`);
    const people = thread.participants.filter((name) => name !== "user");
    const split = this.mentions(input);
    const outsiders = new Set<string>();
    const deliveries = split.mentions.flatMap((mention): Delivery[] => {
      const target = this.find(mention.name);
      if (!target || !people.includes(target.name)) {
        outsiders.add(target?.name ?? mention.name);
        return [];
      }
      const audience = mention.with
        .flatMap((name) => this.find(name)?.name ?? [])
        .filter((name) => people.includes(name));
      return [
        {
          to: target.name,
          kind: "say",
          text: mention.text,
          audience: audience.length > 1 ? audience : undefined,
        },
      ];
    });
    for (const name of outsiders)
      this.append({
        from: "channel",
        to: "user",
        kind: "notice",
        text: `@${name} is not in this thread`,
        thread: thread.id,
      });
    const text = input.trim() || (attachments.length > 0 ? "Attached files" : "");
    // A workflow takes a line that names nobody to the role whose turn is next, so the rounds stay in order.
    const turn =
      thread.workflow && workflowState(thread.workflow, this.threadLines(thread.id), thread.opener);
    if (split.mentions.length === 0 && turn)
      for (const to of turn.next) deliveries.push({ to, kind: "say", text });
    else if (split.mentions.length === 0)
      for (const to of people)
        deliveries.push({ to, kind: "say", text, audience: people.length > 1 ? people : undefined });
    const files = attachments.length > 0 ? attachments : undefined;
    const messages = deliveries.map((delivery) =>
      this.append({ from: "user", ...delivery, attachments: files, thread: thread.id }),
    );
    const workers = messages.filter((message) => message.to !== this.coordinator.name);
    const runsCoordinator = messages.length > workers.length;
    const holdCoordinator = workers.length > 0 && this.delegateWorkers(text, workers, runsCoordinator);
    this.enqueueEach(messages, generation, holdCoordinator);
    const first = messages[0] ?? this.messages.at(-1);
    if (!first) throw new Error("thread post produced no line");
    return { id: first.id };
  }

  /**
   * `ask_agent`: one member calls others as a tool. Each ask is the same line an `@` makes, so the chat
   * looks unchanged. Resolves with the replies, or after the wait with a note that one comes later.
   * `wait: false` is a plain send: it resolves at once, and each reply is the caller's next message.
   */
  async ask(
    from: string,
    to: string | readonly string[],
    text: string,
    { doneWhen, wait = true }: { doneWhen?: string; wait?: boolean } = {},
  ): Promise<string> {
    const caller = this.find(from);
    if (!caller) throw new Error(`No agent ${from}`);
    const names = typeof to === "string" ? [to] : to;
    const callees = [...new Set(names.map((name) => this.find(name)))].filter(
      (callee) => callee !== undefined,
    );
    const unknown = names.filter((name) => !this.find(name));
    if (unknown.length > 0 || callees.length === 0)
      throw new Error(
        `No agent named ${unknown.join(", ") || "(none)"}. Members: ${this.deps.roster.map((member) => member.name).join(", ")}`,
      );
    const turn = this.current.get(caller.name);
    // Inside an open thread the ask stays in it, so only its participants may be asked, as with an `@`.
    const thread = foldThreads(this.messages).find(
      (item) => item.id === turn?.message.thread && item.status === "open",
    );
    // A workflow hands over by reply, so the core can count its rounds.
    if (thread?.workflow)
      throw new Error(
        `This thread is a ${thread.workflow.kind}. Reply, and the channel passes your reply on to the next role.`,
      );
    // Check every name first, so a refused one does not leave the others half sent.
    for (const callee of callees) {
      if (callee.name === caller.name) throw new Error("You cannot ask yourself");
      if (thread && !thread.participants.includes(callee.name))
        throw new Error(`@${callee.name} is not in this thread`);
      if (!thread && !reaches(this.topology, this.deps.roster, caller.name, callee.name))
        throw new Error(`${caller.name} can't reach ${callee.name} in this layout`);
      // The callee is blocked on the caller, so it could never run. The question belongs in the caller's reply.
      if (this.waitsOn(callee.name, caller.name))
        throw new Error(`${callee.name} is waiting on your answer. Put this in your reply instead.`);
    }
    const generation = turn?.generation ?? this.generation;
    const audience = callees.length > 1 ? callees.map((callee) => callee.name) : undefined;
    const answers = await Promise.all(
      callees.map((callee) => {
        const message = this.append({
          from: caller.name,
          to: callee.name,
          kind: kindFor(callee, text, doneWhen),
          text,
          ...(doneWhen ? { doneWhen } : {}),
          ...(audience ? { audience } : {}),
          ...(thread ? { thread: thread.id } : {}),
        });
        if (!this.admit(message, generation)) {
          this.markShown(callee.name, [message]);
          return "Not sent: the channel is waiting for the user, because this request used all its agent-to-agent messages.";
        }
        return new Promise<string>((resolve) => {
          const asker: Asker = {
            name: caller.name,
            to: callee.name,
            generation,
            origin: turn?.origin ?? "user",
            thread: thread?.id,
          };
          const timer = wait
            ? setTimeout(
                () =>
                  this.release(
                    asker,
                    `${callee.name} is still working. Its answer will arrive as your next message, so end your turn.`,
                  ),
                this.deps.askWaitMs ?? ASK_WAIT_MS,
              )
            : undefined;
          asker.settle = (answer) => {
            clearTimeout(timer);
            resolve(answer);
          };
          this.asking.add(asker);
          this.enqueue({ message, generation, preprompted: false, origin: "coordinator", askers: [asker] });
          if (!wait)
            this.release(asker, `Sent to ${callee.name}. The reply will arrive as your next message.`);
        });
      }),
    );
    if (answers.length === 1) return answers[0] ?? "";
    return callees.map((callee, index) => `${callee.name}: ${answers[index]}`).join("\n\n");
  }

  /**
   * `open_thread`: the coordinator starts a thread by tool, the same one a `thread:` line opens.
   * Returns its id. Participants' replies come back as the opener's next messages, inside the thread.
   */
  startThread(
    from: string,
    topic: string,
    participants: readonly string[],
    text: string,
    {
      doneWhen,
      id: wantedId,
      workflow,
      task,
    }: { doneWhen?: string; id?: string; workflow?: ThreadWorkflowRequest; task?: string } = {},
  ) {
    const opener = this.find(from);
    if (!opener) throw new Error(`No agent ${from}`);
    if (!opener.coordinator) throw new Error("Only the coordinator opens threads. Ask it with ask_agent.");
    if (this.turnThread(opener.name))
      throw new Error("A thread cannot open another thread. Open it from the main channel.");
    if (!topic.trim()) throw new Error("Need a topic");
    const resolved = this.resolve(opener.name, participants);
    if (resolved.unknown.length > 0) throw new Error(`No agent named ${resolved.unknown.join(", ")}`);
    if (resolved.blocked.length > 0)
      throw new Error(`${opener.name} can't reach ${resolved.blocked.join(" and ")} in this layout`);
    if (resolved.members.length === 0) throw new Error("Name at least one other participant");
    const names = resolved.members.map((member) => member.name);
    const generation = this.current.get(opener.name)?.generation ?? this.generation;
    const named = (name: string) => this.find(name)?.name ?? name;
    const plan =
      workflow && "readers" in workflow
        ? makeSweep(
            workflow.readers.map(named),
            named(workflow.writer),
            named(workflow.checker),
            named(workflow.critic),
            names,
          )
        : workflow && makeLoop(named(workflow.generator), named(workflow.critic), names);
    // A critic on the generator's own model shares its blind spots, so the review would add little.
    const [maker, critic] =
      plan?.kind === "loop"
        ? [plan.generator, plan.critic].map((name) => this.find(name))
        : plan?.kind === "sweep"
          ? [plan.writer, plan.critic].map((name) => this.find(name))
          : [];
    if (plan && maker && critic && sameModel(maker, critic))
      throw new Error(
        `The critic ${critic.name} runs the same model as the ${plan.kind === "loop" ? "generator" : "writer"} ${maker.name}. A ${plan.kind} needs a critic on a different model: pick another member, or change one of their models in lilac.toml.`,
      );
    if (plan?.kind === "sweep" && !task) throw new Error("A sweep works on a Task. Name it with `task`.");
    // The Task must exist and have an accepted brief. It puts the participants on the Task.
    if (task && !this.deps.beginTask) throw new Error("This channel has no Tasks");
    const taskCode = task ? this.deps.beginTask?.(task, names) : undefined;
    const id = this.threadId(topic.trim(), wantedId);
    this.append({
      from: opener.name,
      to: "user",
      kind: "thread",
      threadStatus: "open",
      thread: id,
      text: topic.trim(),
      audience: [opener.name, ...names],
      ...(plan ? { workflow: plan } : {}),
      ...(taskCode ? { task: taskCode } : {}),
    });
    // A loop starts with its generator, a sweep with its readers. The others read the brief in their own
    // session when the work reaches them.
    const first =
      plan?.kind === "loop" ? [plan.generator] : plan?.kind === "sweep" ? plan.readers : undefined;
    for (const member of first
      ? resolved.members.filter((item) => first.includes(item.name))
      : resolved.members) {
      const message = this.append({
        from: opener.name,
        to: member.name,
        kind: kindFor(member, text, doneWhen),
        text,
        ...(doneWhen ? { doneWhen } : {}),
        ...(names.length > 1 && !plan ? { audience: names } : {}),
        thread: id,
      });
      if (!this.admit(message, generation)) {
        this.markShown(member.name, [message]);
        continue;
      }
      this.enqueue({ message, generation, preprompted: false, origin: "coordinator" });
    }
    return id;
  }

  /**
   * `invite_to_thread` and the header's add-agent control: more members join an open thread. The user and
   * the coordinator may invite. A member who joins reads the thread's lines in its own session when it is
   * next addressed. The coordinator's `text` also goes to each invitee now. Returns the names added.
   */
  inviteToThread(from: string, id: string, names: readonly string[], text?: string) {
    const inviter = from === "user" ? undefined : this.find(from);
    if (from !== "user" && !inviter?.coordinator)
      throw new Error("Only the coordinator invites members to a thread. Ask it with ask_agent.");
    const thread = foldThreads(this.messages).find((item) => item.id === id.replace(/^#/, ""));
    if (!thread) throw new Error(`No thread ${id}`);
    if (thread.status === "closed") throw new Error(`Thread ${thread.id} is closed`);
    const resolved = this.resolve(from, names);
    if (resolved.unknown.length > 0) throw new Error(`No agent named ${resolved.unknown.join(", ")}`);
    if (resolved.blocked.length > 0)
      throw new Error(`${from} can't reach ${resolved.blocked.join(" and ")} in this layout`);
    const joining = resolved.members.filter((member) => !thread.participants.includes(member.name));
    if (joining.length === 0) throw new Error("Already in the thread");
    const added = joining.map((member) => member.name);
    this.append({
      from: "channel",
      to: "user",
      kind: "notice",
      text: `${added.map((name) => `@${name}`).join(", ")} joined the thread`,
      thread: thread.id,
      invited: added,
    });
    const body = text?.trim();
    if (!body || !inviter) return added;
    const generation = this.current.get(inviter.name)?.generation ?? this.generation;
    for (const member of joining) {
      const message = this.append({
        from: inviter.name,
        to: member.name,
        kind: kindFor(member, body),
        text: body,
        thread: thread.id,
      });
      if (!this.admit(message, generation)) this.markShown(member.name, [message]);
      else this.enqueue({ message, generation, preprompted: false, origin: "coordinator" });
    }
    return added;
  }

  /**
   * `rename_thread` and the header's edit dialog: a new topic, and members to remove. The user and the
   * coordinator may edit an open thread. Each change is a notice in the thread, so a restart rebuilds it.
   */
  editThread(from: string, id: string, edit: { topic?: string; remove?: readonly string[] }) {
    if (from !== "user" && !this.find(from)?.coordinator)
      throw new Error("Only the coordinator or the user edits a thread.");
    const thread = foldThreads(this.messages).find((item) => item.id === id.replace(/^#/, ""));
    if (!thread) throw new Error(`No thread ${id}`);
    if (thread.status === "closed") throw new Error(`Thread ${thread.id} is closed`);
    const topic = edit.topic?.trim();
    const leaving = (edit.remove ?? []).flatMap((name) => {
      const member = thread.participants.find((item) => item.toLowerCase() === name.toLowerCase());
      if (!member) throw new Error(`${name} is not in the thread`);
      // The opener closes the thread, so it stays.
      if (member === thread.opener) throw new Error(`${member} opened the thread and stays in it`);
      return member;
    });
    const renaming = Boolean(topic) && topic !== thread.topic;
    if (!renaming && leaving.length === 0) throw new Error("Nothing to change");
    if (topic && renaming)
      this.append({
        from: "channel",
        to: "user",
        kind: "notice",
        text: `Renamed the thread to "${topic}"`,
        thread: thread.id,
        renamed: topic,
      });
    if (leaving.length > 0)
      this.append({
        from: "channel",
        to: "user",
        kind: "notice",
        text: `${leaving.map((name) => `@${name}`).join(", ")} left the thread`,
        thread: thread.id,
        removed: leaving,
      });
    return thread.id;
  }

  /** `close_thread`: the opener ends a thread. Without `id`: the thread of this turn, else its latest open one. */
  endThread(from: string, summary: string, id?: string) {
    const member = this.find(from);
    if (!member) throw new Error(`No agent ${from}`);
    const mine = foldThreads(this.messages).filter(
      (thread) => thread.status === "open" && thread.opener === member.name,
    );
    const current = this.current.get(member.name)?.message.thread;
    const thread = id
      ? mine.find((item) => item.id === id.replace(/^#/, ""))
      : (mine.find((item) => item.id === current) ?? mine.at(-1));
    if (!thread) throw new Error(id ? `You have no open thread ${id}` : "You have no open thread");
    this.closeThread(thread, member.name, summary.trim());
    return thread.id;
  }

  /** `read_thread`: a thread's stub and its lines (only the last `tail`, when given), for a member who has only seen the stub. */
  readThread(id: string, tail?: number) {
    const thread = foldThreads(this.messages).find((item) => item.id === id.replace(/^#/, ""));
    if (!thread) throw new Error(`No thread ${id}`);
    const inside = this.messages.filter(
      (message) => message.thread === thread.id && message.kind !== "thread",
    );
    const lines = (tail && tail > 0 ? inside.slice(-tail) : inside).map((message) => {
      const task = message.doneWhen ? `\ndone-when: ${message.doneWhen}` : "";
      return `${message.from} to ${message.to}: ${message.text}${task}`;
    });
    const summary = thread.summary ? [`Summary: ${thread.summary}`] : [];
    return [threadStub(thread), ...lines, ...summary].join("\n\n");
  }

  /** `list_threads`: one stub per thread, newest first, so a member can find a thread it was never told about. */
  listThreads(status?: "open" | "closed") {
    const threads = foldThreads(this.messages)
      .filter((thread) => !status || thread.status === status)
      .sort((a, b) => b.last - a.last);
    return threads.length > 0 ? threads.map(threadStub).join("\n") : "No threads.";
  }

  private threadLines(id: string) {
    return this.messages.filter((message) => message.thread === id && message.kind !== "thread");
  }

  /**
   * `critic_verdict`: a workflow's judge ends its review. The verdict is kept for the turn, and the reply
   * that ends the turn is routed by it. Only the critic of a loop, or the checker or critic of a sweep
   * on its turn, may call it. The checker cannot approve a report with a hard failure.
   */
  async giveVerdict(from: string, decision: Verdict, feedback?: string) {
    const member = this.find(from);
    const id = member && this.turnThread(member.name);
    const thread = foldThreads(this.messages).find((item) => item.id === id);
    const workflow = thread?.workflow;
    const judges = workflow?.kind === "sweep" ? [workflow.checker, workflow.critic] : [workflow?.critic];
    if (!member || !thread || !workflow || !judges.includes(member.name))
      throw new Error(
        "Only the critic of a loop thread, or the checker or critic of a sweep thread, gives a verdict, on their turn.",
      );
    if (thread.status === "closed" || thread.ended) throw new Error(`This ${workflow.kind} has ended.`);
    if (workflow.kind === "sweep" && !thread.waiting?.includes(member.name))
      throw new Error("It is not your turn in this sweep.");
    if (
      decision === "approve" &&
      workflow.kind === "sweep" &&
      member.name === workflow.checker &&
      thread.task
    ) {
      const blocked = await this.deps.blockApproval?.(thread.task, member.name);
      if (blocked) throw new Error(`You cannot approve yet. ${blocked}`);
    }
    this.verdicts.set(member.name, { decision, ...(feedback?.trim() ? { feedback: feedback.trim() } : {}) });
    const back = workflow.kind === "sweep" ? workflow.writer : workflow.generator;
    return decision === "approve"
      ? "Verdict recorded: approve. End your turn."
      : `Verdict recorded: revise. Your feedback goes to ${back}. End your turn.`;
  }

  /**
   * The user's Continue on a thread paused at its Task's limit: the Task may use the same amount again, and the
   * line each role was waiting on goes out again. Read from the log, so it works after a restart too.
   */
  async continueThread(id: string) {
    const thread = foldThreads(this.messages).find((item) => item.id === id.replace(/^#/, ""));
    if (!thread) throw new Error(`No thread ${id}`);
    if (thread.status === "closed") throw new Error(`Thread ${thread.id} is closed`);
    if (!thread.paused || !thread.task || !thread.workflow)
      throw new Error(`Thread ${thread.id} is not paused`);
    await this.deps.cost?.grant(thread.task);
    this.append({
      from: "channel",
      to: "user",
      kind: "notice",
      text: "Continued",
      thread: thread.id,
      hold: "continued",
    });
    this.hops.delete(`thread:${thread.id}`);
    this.capped.delete(`thread:${thread.id}`);
    const lines = this.threadLines(thread.id);
    for (const name of workflowState(thread.workflow, lines, thread.opener).next) {
      const pending = lines.findLast((line) => line.to === name);
      if (pending && this.admit(pending, this.generation))
        this.enqueue({
          message: pending,
          generation: this.generation,
          preprompted: false,
          origin: "coordinator",
        });
    }
    return { id: thread.id };
  }

  /**
   * The user's Stop: close the thread as "Stopped by you". Returns the members whose turn is running in
   * it, so the caller can cancel them. Lines still waiting in a lane are dropped when they come up.
   */
  stopThread(id: string): string[] {
    const thread = foldThreads(this.messages).find((item) => item.id === id.replace(/^#/, ""));
    if (!thread) throw new Error(`No thread ${id}`);
    if (thread.status === "closed") throw new Error(`Thread ${thread.id} is closed`);
    const running = [...this.current]
      .filter(([, job]) => job.message.thread === thread.id)
      .map(([name]) => name);
    this.closeThread(thread, "user", "Stopped by you");
    return running;
  }

  /** True when `name` is blocked, directly or down the chain, on an answer from `target`. */
  private waitsOn(name: string, target: string): boolean {
    return [...this.asking].some(
      (asker) => asker.name === name && (asker.to === target || this.waitsOn(asker.to, target)),
    );
  }

  /** Return the tool call. Later answers to this asker become a turn instead. */
  private release(asker: Asker, answer: string) {
    asker.settle?.(answer);
    asker.settle = undefined;
    this.asking.delete(asker);
  }

  /** Hand a reply to each member that asked for it: as its tool result if still waiting, else as its next turn. */
  private answer(member: RosterMember, reply: string, askers: Asker[]) {
    const text = reply.trim();
    for (const asker of askers) {
      if (!text) {
        this.release(asker, `${member.name} ended its turn without a reply.`);
        continue;
      }
      const message = this.append({
        from: member.name,
        to: asker.name,
        kind: text.endsWith("?") ? "question" : "report",
        text,
        ...(asker.thread ? { thread: asker.thread } : {}),
      });
      if (!asker.settle) {
        this.forward(message, asker.generation, asker.origin);
        continue;
      }
      // The tool result already put this line in the caller's session.
      this.markShown(asker.name, [message]);
      this.release(asker, text);
    }
  }

  /** Shared paths for a first prompt. The profile line is omitted until that agent's file exists. */
  private async sharedFiles(name: string) {
    const files = this.deps.files;
    if (!files) return;
    const profile = files.profileDir ? path.join(files.profileDir, `${name}.md`) : undefined;
    const present = profile
      ? await access(profile).then(
          () => true,
          () => false,
        )
      : false;
    return { rules: files.rules, ...(present && profile ? { profile } : {}) };
  }

  private get coordinator() {
    const coordinator = this.deps.roster.find((member) => member.coordinator);
    if (!coordinator) throw new Error("the channel has no coordinator");
    return coordinator;
  }

  private find(name: string) {
    const key = name.toLowerCase();
    return this.deps.roster.find((member) => member.name.toLowerCase() === key);
  }

  /** Line-start mentions, where a comma list of roster names after one `@` addresses them all. */
  private mentions(text: string) {
    return splitMentions(text, (name) => this.find(name) !== undefined);
  }

  /**
   * Who this text may be sent to. The user may mention anyone. A member may mention only
   * someone `reaches` allows. A name that matches no member is `unknown`. A member the
   * layout forbids is `blocked`: a quiet note, not a delivery.
   */
  private deliveries(
    from: string,
    text: string,
  ): { deliveries: Delivery[]; unknown: string[]; blocked: string[]; bare: string[] } {
    const unknown: string[] = [];
    const blocked: string[] = [];
    const bare: string[] = [];
    const deliveries = this.mentions(text).mentions.flatMap((mention): Delivery[] => {
      const resolved = this.resolve(from, mention.with);
      unknown.push(...resolved.unknown);
      blocked.push(...resolved.blocked);
      // "@Theory Numerics, Reviewer do x": the bare names are not recipients. Say so.
      for (const name of this.bareNames(mention.text)) if (!bare.includes(name)) bare.push(name);
      const member = resolved.members.find((item) => item.name.toLowerCase() === mention.name.toLowerCase());
      if (!member) return [];
      const audience = resolved.members.map((item) => item.name);
      const body = mention.text;
      const shared = audience.length > 1 ? audience : undefined;
      return [
        {
          to: member.name,
          kind: from === "user" ? "say" : kindFor(member, body, mention.doneWhen),
          text: body,
          doneWhen: mention.doneWhen,
          audience: shared,
        },
      ];
    });
    return { deliveries, unknown, blocked, bare };
  }

  /** Roster names that open a message as a plain list (`Numerics, Reviewer do x`), so they were not mentioned. */
  private bareNames(body: string): string[] {
    const list = /^\s*[A-Za-z][\w-]*(?:\s*(?:,|\band\b)\s*[A-Za-z][\w-]*)+/.exec(body)?.[0];
    if (!list) return [];
    return list
      .split(/,|\band\b/)
      .map((token) => this.find(token.trim())?.name)
      .filter((name): name is string => name !== undefined);
  }

  /** Roster hits for these raw names. Unknown tokens are not members. Blocked ones are, but the layout says no. */
  private resolve(
    from: string,
    names: readonly string[],
  ): { members: RosterMember[]; unknown: string[]; blocked: string[] } {
    const speaker = from === "user" ? undefined : this.find(from);
    const members: RosterMember[] = [];
    const unknown: string[] = [];
    const blocked: string[] = [];
    const seen = new Set<string>();
    for (const name of names) {
      const member = this.find(name);
      if (!member) {
        if (!unknown.some((item) => item.toLowerCase() === name.toLowerCase())) unknown.push(name);
        continue;
      }
      if (seen.has(member.name) || member.name === from) continue;
      // The user is not in the layout. Members are: an @ lands only when this layout allows it.
      if (speaker && !reaches(this.topology, this.deps.roster, speaker.name, member.name)) {
        if (!blocked.some((item) => item.toLowerCase() === member.name.toLowerCase()))
          blocked.push(member.name);
        continue;
      }
      seen.add(member.name);
      members.push(member);
    }
    return { members, unknown, blocked };
  }

  /** One visible note when a line-start `@` matched nobody. It does not wake another agent. */
  /** A recipient written without its own `@` was never sent the message. The coordinator cannot see this notice. */
  private noteBare(names: readonly string[]): ChannelMessage | undefined {
    if (names.length === 0) return;
    const list = names.map((name) => `@${name}`).join(", ");
    return this.append({
      from: "channel",
      to: "user",
      kind: "notice",
      text: `${names.join(", ")} did not get this: each recipient needs its own @ (${list}).`,
    });
  }

  private noteUnknown(names: readonly string[]): ChannelMessage | undefined {
    const unique: string[] = [];
    for (const name of names) {
      if (!unique.some((item) => item.toLowerCase() === name.toLowerCase())) unique.push(name);
    }
    if (unique.length === 0) return;
    const list = unique.map((name) => `@${name}`).join(", ");
    return this.append({ from: "channel", to: "user", kind: "notice", text: `No agent named ${list}` });
  }

  /**
   * The layout refused these names. A notice for the user, and no turn for the target.
   * One line, so a reply that names two unreachable agents does not spam the channel.
   */
  private noteBlocked(from: string, names: readonly string[]) {
    const unique: string[] = [];
    for (const name of names) {
      if (!unique.some((item) => item.toLowerCase() === name.toLowerCase())) unique.push(name);
    }
    if (unique.length === 0) return;
    const list = unique.length === 1 ? unique[0] : unique.join(" and ");
    this.append({
      from: "channel",
      to: "user",
      kind: "notice",
      text: `${from} can't reach ${list} in this layout`,
    });
  }

  /**
   * Parent worker turns under the coordinator. The delegate is recorded while the coordinator's
   * trace turn is open, which is what the agent tree reads. A user `@worker` with no coordinator
   * run still opens that turn, then closes it, so the worker is not a second root.
   */
  private delegateWorkers(summary: string, workers: ChannelMessage[], coordinatorWillRun: boolean) {
    const already = this.open.has(this.coordinator.name);
    if (!already) {
      this.deps.trace.record({ agent: this.coordinator.name, kind: "prompt", text: summary });
      this.open.add(this.coordinator.name);
    }
    for (const worker of workers) {
      this.deps.trace.record({
        agent: this.coordinator.name,
        kind: "delegate",
        to: worker.to,
        task: worker.doneWhen ? `${worker.text}\ndone-when: ${worker.doneWhen}` : worker.text,
      });
    }
    // A user mention with nobody running the coordinator still needs that turn closed, or it stays open.
    if (!already && !coordinatorWillRun) {
      this.deps.trace.record({ agent: this.coordinator.name, kind: "stop", stopReason: "end_turn" });
      this.open.delete(this.coordinator.name);
      return false;
    }
    return !already && coordinatorWillRun;
  }

  /** One waiting turn per agent. That turn reads every line not shown yet, so a second job would run empty. */
  private enqueueEach(messages: ChannelMessage[], generation: number, holdCoordinator: boolean) {
    const started = new Set<string>();
    for (const message of messages) {
      if (started.has(message.to)) continue;
      started.add(message.to);
      this.enqueue({
        message,
        generation,
        preprompted: holdCoordinator && message.to === this.coordinator.name,
        // The user opened every turn this send starts.
        origin: "user",
      });
    }
  }

  private enqueue(job: Job) {
    if (job.message.to === "user") return;
    if (this.deps.runsHere && !this.deps.runsHere(job.message.to)) {
      // The line is already in the log and goes out with the sync. Whoever runs this agent answers it.
      this.away.set(job.message.to, job.generation);
      for (const asker of job.askers ?? [])
        this.release(asker, `${job.message.to} runs on another machine and will answer in the channel.`);
      return;
    }
    const lane = this.lanes.get(job.message.to) ?? [];
    // A job already waiting for the same session will see lines appended after it was queued, and answers this ask too.
    const waiting = lane.find((queued) => queued.message.thread === job.message.thread);
    if (waiting) {
      if (job.askers) waiting.askers = [...(waiting.askers ?? []), ...job.askers];
      return;
    }
    this.scheduled++;
    job.queuedAt ??= this.deps.now?.() ?? Date.now();
    lane.push(job);
    this.lanes.set(job.message.to, lane);
    // Waiting counts only while a turn is already in progress. An idle agent starts at once.
    if (this.active.has(job.message.to)) {
      this.queued.add(job.message.to);
      this.deps.emit({ kind: "queue", agent: job.message.to, waiting: lane.length });
    }
    void this.pump(job.message.to);
  }

  private async pump(name: string) {
    if (this.active.has(name)) return;
    this.active.add(name);
    try {
      for (;;) {
        const lane = this.lanes.get(name);
        const before = lane?.length ?? 0;
        const job = lane?.shift();
        if (!job) break;
        const waiting = lane?.length ?? 0;
        // Emit 0 only to clear a queue that was actually announced. An idle shift says nothing.
        if (this.queued.has(name) && (before > 1 || waiting === 0)) {
          this.deps.emit({ kind: "queue", agent: name, waiting });
          if (waiting === 0) this.queued.delete(name);
        }
        try {
          await this.execute(job);
        } finally {
          this.scheduled--;
          if (this.scheduled === 0) {
            // Hop counts belong to the user message that just finished. The next one starts at zero.
            this.hops.clear();
            this.capped.clear();
            const waiting = this.waiters.splice(0);
            for (const resolve of waiting) resolve();
          }
        }
      }
    } finally {
      this.active.delete(name);
      if ((this.lanes.get(name)?.length ?? 0) > 0) void this.pump(name);
    }
  }

  /** Details of every task the new messages name with `$code`, so each reader knows what is meant. */
  private referencedTasks(messages: readonly ChannelMessage[]): string | undefined {
    const codes = new Set(messages.flatMap((message) => taskCodes(message.text)));
    return codes.size > 0 ? this.deps.taskContext?.([...codes]) : undefined;
  }

  /** The stub (and summary) of every thread the new messages name with `#id`. Unknown ids stay plain text. */
  private referencedThreadBlock(messages: readonly ChannelMessage[]): string | undefined {
    const named = referencedThreads(
      messages.map((message) => message.text).join("\n"),
      foldThreads(this.messages),
    );
    if (named.length === 0) return;
    return `Threads referenced with # in these messages (read_thread shows the lines):\n${named.map((thread) => `- #${thread.id}: ${threadDetails(thread)}`).join("\n")}`;
  }

  private async runTurnHook(when: "before" | "after", member: RosterMember) {
    const text = await this.deps.turnHooks?.[when](member).catch((error: Error) => error.message);
    if (text) this.append({ from: "channel", to: "user", kind: "notice", text });
  }

  private async execute(job: Job) {
    const member = this.find(job.message.to);
    // A line that waited in a lane while its thread closed has nothing left to do.
    if (!member || this.threadClosed(job.message.thread)) {
      for (const asker of job.askers ?? []) this.release(asker, `${job.message.to} dropped this ask.`);
      return;
    }
    const inside = foldThreads(this.messages).find((item) => item.id === job.message.thread);
    // A workflow whose Task is at its limit stops before its next turn and waits for a person. Lines still
    // queued when it pauses are dropped here, and Continue sends the pending one again.
    if (inside?.workflow && inside.task && !inside.ended) {
      const reason = inside.paused ? undefined : this.deps.cost?.reached(inside.task);
      if (reason)
        this.append({
          from: "channel",
          to: "user",
          kind: "notice",
          text: `Paused: ${reason} Continue lets it go on for the same amount again.`,
          thread: inside.id,
          hold: "paused",
        });
      if (reason || inside.paused) {
        for (const asker of job.askers ?? []) this.release(asker, `${job.message.to} dropped this ask.`);
        return;
      }
    }
    this.current.set(member.name, job);
    this.verdicts.delete(member.name);
    this.deps.emit({ kind: "turn", agent: member.name, working: true, thread: job.message.thread });
    if (!job.preprompted) {
      this.deps.trace.record({ agent: member.name, kind: "prompt", text: job.message.text });
      this.open.add(member.name);
    }
    let reply = "";
    let failure: string | undefined;
    try {
      const thread = job.message.thread;
      const session = this.session(member.name, thread);
      let profileNow: string | undefined;
      if (this.deps.profileText) profileNow = await this.deps.profileText(member.name);
      // The allow list lives in the intro. A new profile or a new layout both need that intro again.
      const layoutNow = this.topologyKey;
      const profileChanged =
        profileNow !== undefined && session.introduced && session.sent.profile !== profileNow;
      const layoutChanged = session.introduced && session.sent.topology !== layoutNow;
      if (profileChanged || layoutChanged) resetSession(session);
      const first = !session.introduced;
      const fresh = this.unsent(member, first, thread);
      const summaryNow = await this.deps.readSummary();
      const includeSummary = first || session.sent.summary !== summaryNow;
      // A long-lived session would otherwise keep the rules it started with.
      const ownNow = (await this.deps.ownTasks?.(member.name)) ?? "";
      const rulesNow = (await this.deps.readRules?.()) ?? "";
      const rules = first || session.sent.rules !== rulesNow ? rulesNow || undefined : undefined;
      const steNow = this.deps.steRules ? await this.deps.steRules(member) : { text: "", remind: false };
      const steText = steNow.text.trim();
      // Full text the first time and on change. A reminder after that, so a long thread does not forget.
      const ste = stePromptBlock(session.sent.ste, { text: steText, remind: steNow.remind }, first);
      const kept = first ? await this.deps.readMemory?.(member.name) : undefined;
      // A thread's notes ride on that thread's session. Sent first, then only when someone else changed them.
      const notesHere = thread ? ((await this.deps.readThreadNotes?.(member.name, thread)) ?? "").trim() : "";
      const threadNotes =
        notesHere && (first || session.sent.threadNotes !== notesHere) ? notesHere : undefined;
      await this.runTurnHook("before", member);
      const cwd = await this.deps.cwd(member);
      const prompt = renderPrompt(
        member,
        this.deps.roster,
        tagThreadLines(fresh, foldThreads(this.messages)),
        {
          first,
          thread: this.threadHeader(member, thread),
          summary: includeSummary ? summaryNow : undefined,
          rules,
          tasks:
            [this.referencedTasks(fresh), this.referencedThreadBlock(fresh)].filter(Boolean).join("\n\n") ||
            undefined,
          ownTasks: session.sent.ownTasks !== ownNow ? ownNow || undefined : undefined,
          ste: ste || undefined,
          memory: kept,
          threadNotes,
          files: first ? await this.sharedFiles(member.name) : undefined,
          topology: this.topology,
          working:
            member.coordinator && !thread
              ? this.pending(job.generation).filter((name) => name !== member.name)
              : undefined,
        },
      );
      // A turn in a thread on a Task counts toward the Task.
      const task = inside?.task;
      const started = this.deps.now?.() ?? Date.now();
      if (task) await this.deps.cost?.begin();
      // Set before the run: a note the agent saves during it replaces this, so its own save is not echoed back.
      if (thread) session.sent.threadNotes = notesHere;
      reply = await this.deps.run({
        member,
        thread,
        prompt,
        cwd,
        attachments: fresh.flatMap((message) => message.attachments ?? []),
        queuedAt: job.queuedAt,
      });
      if (task)
        await this.deps.cost?.finish(task, {
          tokens: estimateTokens(prompt) + estimateTokens(reply),
          ms: (this.deps.now?.() ?? Date.now()) - started,
        });
      await this.runTurnHook("after", member);
      this.markShown(member.name, fresh);
      if (includeSummary) session.sent.summary = summaryNow;
      session.sent.ownTasks = ownNow;
      session.sent.rules = rulesNow;
      session.sent.ste = steText;
      if (profileNow !== undefined) session.sent.profile = profileNow;
      session.sent.topology = layoutNow;
      if (first) {
        session.sent.memory = kept?.memory.trim() ?? "";
        session.sent.notepad = kept?.notepad.trim() ?? "";
        session.introduced = true;
      }
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
      // The failed prompt may not have reached the model, so its notes go out again next turn.
      if (job.message.thread) this.session(member.name, job.message.thread).sent.threadNotes = undefined;
    }
    this.current.delete(member.name);
    this.deps.emit({ kind: "turn", agent: member.name, working: false, thread: job.message.thread });
    // A finished turn has no tool call in flight. An ask still waiting was cut off, so its answer becomes a turn.
    for (const asker of this.asking) if (asker.name === member.name) this.release(asker, "");
    if (failure) {
      this.deps.trace.record({ agent: member.name, kind: "error", message: failure });
      this.open.delete(member.name);
      this.append({ from: "channel", to: "user", kind: "notice", text: failure });
      // A delegated worker reports the failure back. A user-opened turn already notified the user.
      if (job.askers?.length) this.answer(member, failure, job.askers);
      else if (!member.coordinator && job.origin === "coordinator") {
        this.forward(
          this.append({ from: member.name, to: this.coordinator.name, kind: "report", text: failure }),
          job.generation,
        );
      }
      return;
    }
    if (job.askers?.length) {
      this.deps.trace.record({ agent: member.name, kind: "stop", stopReason: "end_turn" });
      this.open.delete(member.name);
      // After `stop`, so a late answer is not recorded as this member delegating to its caller.
      this.answer(member, reply, job.askers);
      return;
    }
    // Route mentions before `stop`, so `delegate` still sees this turn as the caller.
    this.routeReply(member, reply, job.generation, job.origin, job.message.thread);
    this.deps.trace.record({ agent: member.name, kind: "stop", stopReason: "end_turn" });
    this.open.delete(member.name);
  }

  /**
   * An agent's reply. A user-opened worker turn with no `@` to the coordinator is a `say` to the
   * user (`to` is `user`, so the chat shows the line to you). The coordinator sees that line later
   * and is not run. Any other worker reply goes to the coordinator. A peer the layout allows
   * is woken as well. A peer it does not allow becomes a notice and is not run.
   */
  private routeReply(
    member: RosterMember,
    reply: string,
    generation: number,
    origin: TurnOrigin,
    thread?: string,
  ) {
    // `trim` leaves a zero-width space, so a deliberate silence would post as an empty bubble.
    const trimmed = visibleReply(reply);
    const verdict = this.verdicts.get(member.name);
    this.verdicts.delete(member.name);
    // A critic may give its verdict by tool and say nothing more. The verdict still moves the loop.
    if (!trimmed && !verdict) return;
    if (this.routeThreadReply(member, trimmed, generation, origin, thread, verdict)) return;
    if (!trimmed) return;
    // Only the coordinator opens a thread. The `@` lines after `thread:` become its participants.
    const opened = member.coordinator ? this.openThread(member.name, trimmed) : undefined;
    const body = opened?.rest ?? trimmed;
    const routed = this.deliveries(member.name, body);
    this.noteUnknown(routed.unknown);
    this.noteBlocked(member.name, routed.blocked);
    this.noteBare(routed.bare);
    const mentions = routed.deliveries;
    if (!member.coordinator) {
      // The coordinator still receives the whole reply below. Peers get only their own slice.
      this.deliverPeers(
        member,
        mentions.filter((mention) => mention.to !== this.coordinator.name),
        generation,
        origin,
      );
      const mentionsCoordinator = mentions.some((mention) => mention.to === this.coordinator.name);
      switch (origin) {
        case "user":
          if (!mentionsCoordinator) {
            // The user opened the turn. The line stays in the transcript for the coordinator's next prompt.
            this.append({ from: member.name, to: "user", kind: "say", text: trimmed });
            return;
          }
          break;
        case "coordinator":
          break;
        default: {
          const unreachable: never = origin;
          throw new Error(`unexpected turn origin ${String(unreachable)}`);
        }
      }
      const message = this.append({
        from: member.name,
        to: this.coordinator.name,
        kind: trimmed.endsWith("?") ? "question" : "report",
        text: trimmed,
      });
      this.forward(message, generation);
      return;
    }
    if (mentions.length === 0) {
      // An @ that named nobody is already a notice. It is not an answer to the user.
      // The user's attention is the scarce resource. While agents still work on this request, a plain
      // reply is folded as status. A question still reaches the user, since it needs them.
      const status = this.pending(generation).length > 0 && !trimmed.endsWith("?");
      if (routed.unknown.length === 0)
        this.append({ from: member.name, to: "user", kind: status ? "status" : "say", text: trimmed });
      return;
    }
    // Words before the first @ are for the user. The @ lines are still the tasks.
    const preamble = this.mentions(body).preamble;
    if (preamble) this.append({ from: member.name, to: "user", kind: "say", text: preamble });
    const seen = new Set<string>();
    for (const delivery of mentions) {
      const message = this.append({
        from: member.name,
        ...delivery,
        ...(opened ? { thread: opened.id } : {}),
      });
      if (!this.admit(message, generation)) {
        // The line stays in the transcript. It must not show up in a later prompt.
        this.markShown(message.to, [message]);
        continue;
      }
      if (seen.has(message.to)) continue;
      seen.add(message.to);
      // The coordinator opened this worker turn.
      this.enqueue({ message, generation, preprompted: false, origin: "coordinator" });
    }
  }

  /**
   * Wake a peer this reply named. The job keeps the sender's origin, so a plain reply still
   * returns to the user or to Lead, the same as if Lead had delegated the turn.
   */
  private deliverPeers(from: RosterMember, deliveries: Delivery[], generation: number, origin: TurnOrigin) {
    const seen = new Set<string>();
    for (const delivery of deliveries) {
      if (seen.has(delivery.to)) continue;
      seen.add(delivery.to);
      const message = this.append({ from: from.name, ...delivery });
      if (!this.admit(message, generation)) {
        this.markShown(message.to, [message]);
        continue;
      }
      this.enqueue({ message, generation, preprompted: false, origin });
    }
  }

  /**
   * Open the thread `input` asks for, if it has a `thread:` line and names someone to talk to.
   * Participants are the opener (when a member) and the members the `@` lines name.
   */
  private openThread(opener: string, input: string): { id: string; rest: string } | undefined {
    const { open, rest } = parseThreadDirectives(input);
    if (open === undefined) return;
    const named = this.resolve(
      opener,
      this.mentions(rest).mentions.map((mention) => mention.name),
    ).members;
    if (named.length === 0) return;
    const participants = [...(opener === "user" ? [] : [opener]), ...named.map((member) => member.name)];
    const id = this.threadId(open);
    this.append({
      from: opener,
      to: "user",
      kind: "thread",
      threadStatus: "open",
      thread: id,
      text: open,
      audience: participants,
    });
    return { id, rest };
  }

  /** A readable id from the topic, unique among all threads. The opener may pass its own, which is refused if taken. */
  private threadId(topic: string, wanted?: string) {
    const threads = foldThreads(this.messages);
    if (wanted === undefined) return newThreadId(topic, threads);
    const id = checkCode(wanted);
    if (threads.some((thread) => thread.id === id)) throw new Error(`Thread id ${id} is taken`);
    return id;
  }

  private threadClosed(id?: string) {
    return (
      id !== undefined &&
      foldThreads(this.messages).some((thread) => thread.id === id && thread.status === "closed")
    );
  }

  /** Post the close line. Its summary is the only thing non-participants ever read. */
  private closeThread(thread: ChannelThread, closer: string, summary: string) {
    // The sessions that worked in the thread end with it. The main channel keeps only the summary.
    for (const key of this.sessions.keys()) if (key.endsWith(`\0${thread.id}`)) this.sessions.delete(key);
    this.deps.onThreadClosed?.(thread.id);
    return this.append({
      from: closer,
      to: "user",
      kind: "thread",
      threadStatus: "closed",
      thread: thread.id,
      text: summary || "(no summary)",
    });
  }

  /** `thread-done:` closes the thread of the current turn, else that speaker's latest open one. */
  private closeLatestThread(speaker: string, text: string, current?: string) {
    const { close } = parseThreadDirectives(text);
    if (close === undefined) return;
    const mine = foldThreads(this.messages).filter(
      (thread) => thread.status === "open" && thread.opener === speaker,
    );
    const open = mine.find((thread) => thread.id === current) ?? mine.at(-1);
    return open ? this.closeThread(open, speaker, close) : undefined;
  }

  /**
   * A reply inside a thread stays inside it. Participants may address each other, and a reply with
   * no `@` goes to the opener, or to the user when the user posted the line this turn answers.
   * The opener closes with `thread-done:`. False means this reply is not a thread's, so the ordinary routing handles it.
   */
  private routeThreadReply(
    member: RosterMember,
    text: string,
    generation: number,
    origin: TurnOrigin,
    threadId?: string,
    verdict?: { decision: Verdict; feedback?: string },
  ) {
    if (text && this.closeLatestThread(member.name, text, threadId)) return true;
    const thread = foldThreads(this.messages).find((item) => item.id === threadId);
    if (!thread) return false;
    if (thread.status === "closed") {
      // A turn that outlived the close. Keep its words in the thread, and wake no one.
      if (text) this.append({ from: member.name, to: "user", kind: "say", text, thread: thread.id });
      return true;
    }
    if (thread.workflow && !thread.ended) {
      const routed =
        thread.workflow.kind === "sweep"
          ? this.routeSweepReply(thread, thread.workflow, member, text, generation, verdict)
          : this.routeLoopReply(thread, thread.workflow, member, text, generation, verdict);
      if (routed) return true;
    }
    if (!text) return true;
    const people = new Set(thread.participants);
    const outsiders: string[] = [];
    const deliveries = this.mentions(text).mentions.flatMap((mention): Delivery[] => {
      const target = this.find(mention.name);
      if (!target || target.name === member.name) return [];
      if (!people.has(target.name)) {
        outsiders.push(target.name);
        return [];
      }
      const audience = mention.with
        .flatMap((name) => this.find(name)?.name ?? [])
        .filter((name) => people.has(name));
      return [
        {
          to: target.name,
          kind: kindFor(target, mention.text, mention.doneWhen),
          text: mention.text,
          doneWhen: mention.doneWhen,
          audience: audience.length > 1 ? audience : undefined,
        },
      ];
    });
    for (const name of outsiders)
      this.append({
        from: "channel",
        to: "user",
        kind: "notice",
        text: `@${name} is not in this thread`,
        thread: thread.id,
      });
    if (deliveries.length === 0) {
      // No one named: answer the opener. The opener's own plain reply stays in the thread, for the user.
      const to = member.name === thread.opener || origin === "user" ? "user" : thread.opener;
      const kind = to === "user" ? "say" : text.endsWith("?") ? "question" : "report";
      deliveries.push({ to, kind, text });
    }
    const seen = new Set<string>();
    for (const delivery of deliveries) {
      const message = this.append({ from: member.name, ...delivery, thread: thread.id });
      if (!this.admit(message, generation)) {
        this.markShown(message.to, [message]);
        continue;
      }
      if (seen.has(message.to)) continue;
      seen.add(message.to);
      // A user-opened thread, or a turn the user's thread post started, keeps answering the user.
      this.enqueue({
        message,
        generation,
        preprompted: false,
        origin: thread.opener === "user" ? "user" : origin,
      });
    }
    return true;
  }

  /**
   * A loop role's reply, passed on by the core and not by the words in it: the generator's draft goes to
   * the critic, and the critic's verdict decides between another round and the end. When the loop ends,
   * the opener gets the last review and a notice, and closes the thread with a summary.
   * False means this member is not a role in the loop.
   */
  private routeLoopReply(
    thread: ChannelThread,
    workflow: LoopWorkflow,
    member: RosterMember,
    text: string,
    generation: number,
    given?: { decision: Verdict; feedback?: string },
  ) {
    if (member.name !== workflow.generator && member.name !== workflow.critic) return false;
    const reviews = this.threadLines(thread.id).filter((line) => line.verdict).length + 1;
    const isCritic = member.name === workflow.critic;
    // A critic that gave no verdict asks for another round, and that still counts as a round.
    const verdict = isCritic ? (given ?? { decision: "revise" as const }) : undefined;
    const ended = verdict && endsLoop(verdict.decision, reviews, loopRounds(workflow));
    const to = ended ? thread.opener : isCritic ? workflow.generator : workflow.critic;
    const fallback = verdict?.decision === "approve" ? "Approved." : "Revise.";
    const body = [text, verdict?.feedback].filter(Boolean).join("\n\n") || fallback;
    const message = this.append({
      from: member.name,
      to,
      kind: "say",
      text: body,
      thread: thread.id,
      ...(verdict ? { verdict: verdict.decision } : {}),
    });
    if (verdict) this.saveReview(thread, member, verdict.decision, body);
    if (ended)
      this.append({
        from: "channel",
        to: "user",
        kind: "notice",
        text:
          ended === "approved"
            ? `Loop ended: ${member.name} approved in round ${reviews}`
            : `Loop ended: ${reviews} rounds without approval`,
        thread: thread.id,
      });
    if (!this.admit(message, generation)) this.markShown(to, [message]);
    else this.enqueue({ message, generation, preprompted: false, origin: "coordinator" });
    return true;
  }

  /**
   * A sweep role's reply, passed on by the core like a loop's. A reader's goes to the writer, which wakes
   * when the last reader has answered. The writer's goes to the checker. A judge's verdict sends the report
   * back to the writer, on to the critic, or ends the sweep, and then the opener gets the last line.
   * False means it is not this member's turn, so the ordinary thread routing takes the reply.
   */
  private routeSweepReply(
    thread: ChannelThread,
    workflow: SweepWorkflow,
    member: RosterMember,
    text: string,
    generation: number,
    given?: { decision: Verdict; feedback?: string },
  ) {
    const lines = this.threadLines(thread.id);
    if (!nextInSweep(workflow, lines, thread.opener).next.includes(member.name)) return false;
    const judge = member.name === workflow.checker || member.name === workflow.critic;
    // A judge that gave no verdict asks for another round, and that still counts as a round.
    const verdict = judge ? (given ?? { decision: "revise" as const }) : undefined;
    const after = nextInSweep(
      workflow,
      [...lines, { from: member.name, verdict: verdict?.decision }],
      thread.opener,
    );
    const reading = after.stage === "read";
    const to = reading ? workflow.writer : (after.next[0] ?? thread.opener);
    const fallback = verdict ? (verdict.decision === "approve" ? "Approved." : "Revise.") : "Done.";
    const body = [text, verdict?.feedback].filter(Boolean).join("\n\n") || fallback;
    const message = this.append({
      from: member.name,
      to,
      kind: "say",
      text: body,
      thread: thread.id,
      ...(verdict ? { verdict: verdict.decision } : {}),
    });
    if (verdict) this.saveReview(thread, member, verdict.decision, body);
    if (after.ended)
      this.append({
        from: "channel",
        to: "user",
        kind: "notice",
        text:
          after.ended === "approved"
            ? `Sweep ended: ${member.name} approved in round ${after.round}`
            : `Sweep ended: ${after.round} rounds without approval`,
        thread: thread.id,
      });
    // Earlier readers' lines wait in the thread, and the writer's prompt carries them all.
    if (reading) return true;
    if (!this.admit(message, generation)) this.markShown(to, [message]);
    else this.enqueue({ message, generation, preprompted: false, origin: "coordinator" });
    return true;
  }

  /** A judge's verdict in a Task thread is saved as the Task's review, next to its report. */
  private saveReview(thread: ChannelThread, member: RosterMember, verdict: Verdict, text: string) {
    if (!thread.task) return;
    const role =
      thread.workflow?.kind === "sweep" && member.name === thread.workflow.checker ? "check" : "critic";
    void this.deps
      .saveReview?.({ code: thread.task, role, by: member.name, model: member.model, verdict, text })
      .catch((error: Error) =>
        this.append({
          from: "channel",
          to: "user",
          kind: "notice",
          text: `The ${role === "check" ? "checker's" : "critic's"} verdict was not saved on the Task: ${error.message}`,
          thread: thread.id,
        }),
      );
  }

  /**
   * One agent-to-agent hop. Past the cap, the channel waits for the user instead of delivering.
   * A coordinator recipient does not read `origin`. A late answer passes its worker's own.
   */
  private forward(message: ChannelMessage, generation: number, origin: TurnOrigin = "user") {
    if (!this.admit(message, generation)) {
      if (message.to !== "user") this.markShown(message.to, [message]);
      return;
    }
    this.enqueue({ message, generation, preprompted: false, origin });
  }

  /** Members with a turn running or queued for this user message: the work the coordinator is waiting on. */
  private pending(generation: number) {
    const names = new Set<string>();
    // Work inside a thread is not what the main reply waits on, so it never folds that reply into status.
    const main = (job: Job) => job.generation === generation && !job.message.thread;
    for (const [name, job] of this.current) if (main(job)) names.add(name);
    for (const [name, lane] of this.lanes) if (lane.some(main)) names.add(name);
    for (const [name, asked] of this.away) if (asked === generation) names.add(name);
    return [...names];
  }

  /** Count the hop and record the delegate. False means the line is not delivered. */
  private admit(message: ChannelMessage, generation: number) {
    if (message.to === "user") return false;
    // A thread has its own budget, so a long loop does not use up the main channel's.
    const budget = message.thread ? `thread:${message.thread}` : generation;
    const cap = message.thread ? THREAD_HOP_CAP : HOP_CAP;
    const used = this.hops.get(budget) ?? 0;
    if (used >= cap) {
      if (!this.capped.has(budget)) {
        this.capped.add(budget);
        this.append({
          from: "channel",
          to: "user",
          kind: "notice",
          text: "waiting for you",
          ...(message.thread ? { thread: message.thread } : {}),
        });
        this.deps.emit({ kind: "hop", hops: used, cap, waiting: true });
      }
      return false;
    }
    const hops = used + 1;
    this.hops.set(budget, hops);
    // Stamped before the line is written (writes wait a tick), so the count reaches the other machines.
    message.hops = hops;
    this.deps.emit({ kind: "hop", hops, cap, waiting: false });
    const target = this.find(message.to);
    // A worker answering the coordinator is not a child of that worker. Only worker-bound mentions parent.
    if (target && !target.coordinator && this.open.has(message.from)) {
      this.deps.trace.record({
        agent: message.from,
        kind: "delegate",
        to: target.name,
        task: message.doneWhen ? `${message.text}\ndone-when: ${message.doneWhen}` : message.text,
      });
    }
    return true;
  }

  /**
   * Messages this member may see and has not been shown. The session already holds the earlier ones,
   * including its own replies, which only a fresh session (the first turn) needs replayed.
   */
  private unsent(member: RosterMember, first: boolean, thread?: string) {
    const { shown, prunedCount } = this.session(member.name, thread);
    const fresh = this.visible(member, prunedCount, thread).filter(
      (message) => !shown.has(message.id) && (first || message.from !== member.name),
    );
    if (!first) return fresh;
    const prior = fresh.filter((message) => this.replayed.has(message.id));
    if (prior.length <= REPLAY_CAP) return fresh;
    const omitted = prior.slice(0, prior.length - REPLAY_CAP);
    this.markShown(member.name, omitted);
    const omittedIds = new Set(omitted.map((message) => message.id));
    return fresh.filter((message) => !omittedIds.has(message.id));
  }

  private markShown(name: string, messages: ChannelMessage[]) {
    for (const message of messages) this.session(name, sessionThread(message)).shown.add(message.id);
  }

  /**
   * Messages for this member's session. The main session reads main-channel lines, and for each thread
   * only its open and close stubs. A thread session reads every line of that thread, and nothing else.
   * The coordinator also sees user lines and a worker's reply to the user in the main channel.
   */
  private visible(member: RosterMember, since: number, thread?: string) {
    const lines = this.messages.slice(since);
    if (thread !== undefined) {
      const inside = foldThreads(this.messages).find((item) => item.id === thread);
      if (!inside?.participants.includes(member.name)) return [];
      return lines.filter((message) => message.thread === thread && message.kind !== "thread");
    }
    return lines.filter((message) => {
      if (message.thread) return message.kind === "thread";
      if (message.to === member.name || message.from === member.name) return true;
      if (!member.coordinator) return false;
      if (message.from === "user") return true;
      const speaker = this.find(message.from);
      // A worker answering the user stays in the coordinator's next prompt. It does not start a turn.
      return message.to === "user" && speaker !== undefined && !speaker.coordinator;
    });
  }

  /** The line that tells a thread session where it is, and its role in a loop. Absent in the main channel. */
  private threadHeader(member: RosterMember, id?: string) {
    const thread = foldThreads(this.messages).find((item) => item.id === id);
    if (!thread) return undefined;
    const flow = thread.workflow;
    if (flow?.kind === "loop" && flow.generator === member.name)
      return `${threadStub(thread)}. You are the generator of a loop: reply with your draft, and the channel passes it to ${flow.critic} and brings the feedback back`;
    if (flow?.kind === "loop" && flow.critic === member.name)
      return `${threadStub(thread)}. You are the critic of a loop: review the draft, then call critic_verdict (approve ends the loop, revise sends your feedback to ${flow.generator})`;
    if (flow?.kind === "sweep") {
      const on = thread.task ? ` on $${thread.task}` : "";
      const sweep = `${threadStub(thread)}. You are the`;
      if (flow.readers.includes(member.name))
        return `${sweep} reader of a literature sweep${on}: search, add papers to the graph, read them, and reply with claims, each with an exact quote and source:<key>. The channel passes your reply to ${flow.writer}`;
      if (flow.writer === member.name)
        return `${sweep} writer of a literature sweep${on}: write one report with write_report from the readers' claims, then reply. The channel passes it to ${flow.checker}, and brings the feedback back`;
      if (flow.checker === member.name)
        return `${sweep} checker of a literature sweep${on}: run check_report, look by hand for what it cannot find, never edit the report, then call critic_verdict (approve only with no hard failure; revise sends your findings to ${flow.writer})`;
      if (flow.critic === member.name)
        return `${sweep} critic of a literature sweep${on}: read the brief, the report and the check result, then call critic_verdict (approve ends the sweep, revise sends your feedback to ${flow.writer})`;
    }
    return threadStub(thread);
  }

  private append(fields: Omit<ChannelMessage, "id" | "time">): ChannelMessage {
    const message: ChannelMessage = {
      ...fields,
      id: this.machineTag ? `${this.machineTag}.${++this.seq}` : String(++this.seq),
      time: this.deps.now?.() ?? Date.now(),
    };
    this.track(message);
    this.record(message);
    return message;
  }

  /** Put a line in the log: memory, the app, then disk. */
  private record(message: ChannelMessage) {
    this.messages.push(message);
    this.deps.emit({ kind: "message", message });
    const persist = this.deps.persist;
    // A failed line does not block the next one. `settled` still rejects with the first failure.
    if (persist) {
      this.writing = this.writing.then(() =>
        persist(message).catch((error: unknown) => {
          this.writeError ??= error;
        }),
      );
    }
  }
}

/** Drop U+200B–U+200D, U+2060, and U+FEFF, then trim. A reply of only those is silence. */
function visibleReply(reply: string) {
  return reply.replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").trim();
}

/** A member-to-member line: to the coordinator a question or report, to a worker a task when it has a `done-when`. */
function kindFor(target: RosterMember, text: string, doneWhen?: string): ChannelKind {
  if (target.coordinator) return text.endsWith("?") ? "question" : "report";
  return doneWhen ? "task" : "say";
}

/**
 * The first prompt names the member, the coordinator, the shared rules, and the project summary.
 * Later prompts are only the messages not sent yet. The text is the same for every harness.
 */
export function renderPrompt(
  member: RosterMember,
  roster: readonly RosterMember[],
  messages: ChannelMessage[],
  intro?: {
    first: boolean;
    summary?: string;
    rules?: string;
    /** ASD-STE100 for this turn: the full text, a reminder, or the off line. */
    ste?: string;
    files?: { rules: string; profile?: string };
    /** The tasks this member is on. Only the turns where that text is new carry it. */
    ownTasks?: string;
    /** The stub of the thread this session works in. First prompt of a thread session only. */
    thread?: string;
    /** What this agent kept: memory, notepad and its topic titles. First prompt of a session only. */
    memory?: AgentMemory;
    /** The agent's notes for this thread: on the thread session's first prompt, and again when they change. */
    threadNotes?: string;
    /** Task details for the `$code` references in these messages. Sent on every turn that has any. */
    tasks?: string;
    /** Who this member may @. Only the first prompt of a session (or a layout change) carries it. */
    topology?: ChannelTopology;
    /** Coordinator only: members still working on this request, so it can wait instead of posting progress. */
    working?: readonly string[];
  },
) {
  const lines = messages.map((message) => {
    const task = message.doneWhen ? `\ndone-when: ${message.doneWhen}` : "";
    const attached = message.attachments?.length ? `\n${attachmentPromptBlock(message.attachments)}` : "";
    const body = `${message.from}: ${message.text}${task}${attached}`;
    const audience = message.audience;
    if (!audience || audience.length < 2) return body;
    // Co-addressed agents still see the other names. Say this copy is for them.
    const list = audience.map((name) => `@${name}`).join(", ");
    return `Message to you from ${message.from}. Recipients: ${list}.\n\n${body}`;
  });
  const waiting = intro?.working?.length
    ? `\n\nStill working on this request: ${intro.working.join(", ")}. A reply to the user now is folded as status; end your turn unless you need the user.`
    : "";
  const body = `${lines.join("\n\n")}${waiting}`;
  // Later turns omit the summary until it changes. Undefined means "not this turn".
  const summaryBlock =
    intro?.summary !== undefined ? `Project summary\n${intro.summary.trim() || "(empty)"}\n\n` : "";
  // A later turn carries the rules only when the file changed since this session last saw them.
  const rulesUpdate = intro?.rules?.trim()
    ? `Channel rules (updated, these replace the earlier ones)\n${intro.rules.trim()}\n\n`
    : "";
  const steBlock = intro?.ste?.trim() ? `${intro.ste.trim()}\n\n` : "";
  const tasksBlock = [intro?.ownTasks, intro?.tasks]
    .filter(Boolean)
    .map((block) => `${block}\n\n`)
    .join("");
  const noted = intro?.threadNotes ? `Your notes for this thread\n${intro.threadNotes}\n\n` : "";
  if (!intro?.first) return `${rulesUpdate}${steBlock}${summaryBlock}${noted}${tasksBlock}${body}`;
  const coordinator = roster.find((item) => item.coordinator);
  const identity = member.coordinator
    ? `You are ${member.name} (${member.role}). You are the coordinator. The user's attention is the scarcest resource: write to the user only when the results have come together, or you need their decision.`
    : `You are ${member.name} (${member.role}). Coordinator: ${coordinator?.name ?? "none"}.`;
  // The layout can change between turns. This line is what the model is allowed to @.
  const may = addressLine(recipients(intro.topology ?? CENTRAL_TOPOLOGY, roster, member.name));
  const rules = intro.rules?.trim() ? `${intro.rules.trim()}\n\n` : "";
  // Workers run in their own worktree, so the shared files are named by absolute path.
  const profile = intro?.files?.profile ? `\nProfile: ${intro.files.profile}` : "";
  const files = intro?.files
    ? `Shared files, by absolute path (not your worktree's copy):\nRules: ${intro.files.rules} (re-read after any context reset)${profile}\n\n`
    : "";
  const kept = intro.memory;
  const memory = [
    kept?.memory.trim() && `Your memory (true next week, kept from earlier sessions)\n${kept.memory.trim()}`,
    kept?.notepad.trim() && `Your notepad (true today)\n${kept.notepad.trim()}`,
    kept?.topics.length &&
      `Your topic files (open one with recall)\n${kept.topics.map((topic) => `- ${topic.name}: ${topic.title}`).join("\n")}`,
  ]
    .filter(Boolean)
    .map((block) => `${block}\n\n`)
    .join("");
  const inThread = intro.thread
    ? `You are working inside this thread: ${intro.thread}. This session holds only its lines, not the main channel. Answer here.\n\n`
    : "";
  return `${identity}\n${may}\n\n${inThread}${files}${rules}${steBlock}${memory}${noted}${summaryBlock}${tasksBlock}${body}`;
}
