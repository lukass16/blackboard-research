import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { estimateTokens } from "../context/provider.js";
import { listThreadNotes, memoryLimit, moveMemory, readMemory, rewriteMemory } from "../memory/store.js";
import type { ChannelMessage, DreamReason, DreamRecord, DreamResult } from "../protocol.js";
import type { Channel } from "./engine.js";
import { foldThreads } from "./threads.js";

/**
 * Dream: an agent prunes its own context. A harness's history cannot be edited, so pruning is a
 * managed reset. The agent writes down what it must keep (its memory), Lilac backs up what is about
 * to go, then the session restarts from fixed context + memory + only newer messages.
 */

/** At least one dream a day. */
export const DREAM_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** An idle agent whose context is this full dreams early, though its daily dream is not due. */
export const FULL_FRACTION = 0.7;
/** At most one early dream this often per agent, so a full context cannot cost a model reply every tick. */
export const FULL_GAP_MS = 2 * 60 * 60 * 1000;
/** A reply shorter than this is treated as "nothing", and nothing is pruned. */
const MEMORY_MIN_CHARS = 20;

const dreamsDir = (root: string) => path.join(root, ".lilac", "dreams");
const stateFile = (root: string) => path.join(dreamsDir(root), "state.json");

/** Last dream per agent. Persisted so a restart does not reset the daily clock. */
export async function readDreams(root: string): Promise<Record<string, DreamRecord>> {
  try {
    return JSON.parse(await readFile(stateFile(root), "utf8")) as Record<string, DreamRecord>;
  } catch {
    return {};
  }
}

async function writeDreams(root: string, state: Record<string, DreamRecord>) {
  await mkdir(dreamsDir(root), { recursive: true });
  await writeFile(stateFile(root), `${JSON.stringify(state, null, 2)}\n`);
}

/**
 * Members due to dream: daily when their last dream is over a day old, or early (`full`) when their context
 * is at least 70% full and the last dream is over 2 hours old. `fullness` is 0 to 1 of the window.
 */
export function dueForDream(
  names: readonly string[],
  state: Record<string, DreamRecord>,
  now: number,
  fullness: (name: string) => number = () => 0,
): { name: string; reason: DreamReason }[] {
  return names.flatMap((name): { name: string; reason: DreamReason }[] => {
    const since = now - (state[name]?.at ?? 0);
    if (since >= DREAM_INTERVAL_MS) return [{ name, reason: "daily" }];
    if (since >= FULL_GAP_MS && fullness(name) >= FULL_FRACTION) return [{ name, reason: "full" }];
    return [];
  });
}

/** What a dream shows the agent to tidy. */
export type DreamInput = { memory: string; notepad: string; threads: { id: string; text: string }[] };

export function dreamPrompt(agent: string, input: DreamInput) {
  const { memory, notepad, threads } = input;
  return [
    `Dream. ${agent}, your context is about to be pruned: this session will end and the next one starts fresh.`,
    'Reply with two parts and nothing else: "## Memory" and "## Notepad". They are the only things you will carry over, besides your profile, the shared rules and the project summary.',
    "Memory is what stays true next week: decisions and why, facts you verified, user preferences, where things live. Notepad is what is true today: the current plan, half-done results, things to check. Drop chatter, finished detail, anything the files already say.",
    ...(threads.length
      ? [
          "The threads below are closed. Fold anything that must outlast them into memory; their notes are archived after this dream.",
        ]
      : []),
    "Write short Markdown, under 1500 words in all. Do not use tools or edit files.",
    memory.trim() ? `Your current memory:\n\n${memory.trim()}` : "You have no memory yet.",
    notepad.trim() ? `Your current notepad:\n\n${notepad.trim()}` : "Your notepad is empty.",
    ...threads.map((thread) => `Your notes from closed thread ${thread.id}:\n\n${thread.text.trim()}`),
  ].join("\n\n");
}

const HEADING = /^##[ \t]+(Memory|Notepad)[ \t]*$/gim;

/** A reply without the headings is memory only, and leaves the notepad alone. */
export function splitDream(reply: string): { memory: string; notepad?: string } {
  const marks = [...reply.matchAll(HEADING)];
  if (!marks.some((mark) => mark[1]?.toLowerCase() === "memory")) return { memory: reply.trim() };
  const part = (name: string) => {
    const at = marks.findIndex((mark) => mark[1]?.toLowerCase() === name);
    const mark = marks[at];
    if (!mark) return undefined;
    return reply.slice(mark.index + mark[0].length, marks[at + 1]?.index ?? reply.length).trim();
  };
  return { memory: part("memory") ?? "", notepad: part("notepad") };
}

/** Estimated tokens in a session's context: what it was sent, plus the conversation it holds. */
export const contextTokens = (sent: ReturnType<Channel["contextOf"]>) =>
  Object.values({
    profile: sent.profile,
    rules: sent.rules,
    style: sent.style,
    summary: sent.summary,
    tasks: sent.tasks,
    memory: sent.memory,
    notepad: sent.notepad,
    threadNotes: sent.threadNotes,
    conversation: transcript(sent.messages),
  }).reduce((sum, text) => sum + estimateTokens(text), 0);

const transcript = (messages: readonly ChannelMessage[]) =>
  messages
    .map((m) => `[${new Date(m.time).toISOString()}] ${m.from} -> ${m.to} (${m.kind}): ${m.text}`)
    .join("\n\n");

/** A file over its limit is cut at a line, never mid-sentence, so a rambling reply cannot refill the context. */
function capText(text: string, scope: "memory" | "notepad") {
  const max = memoryLimit(scope) - 1;
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return cut.slice(0, Math.max(cut.lastIndexOf("\n"), 0) || max);
}

export type DreamDeps = {
  root: string;
  channel: Pick<Channel, "holdForDream" | "contextOf" | "pruneContext" | "history" | "userRequestOpen">;
  /** One turn in the agent's own session. The reply is the new memory. */
  ask: (agent: string, prompt: string) => Promise<string>;
  /** Close the agent's process so the next turn starts clean. */
  drop: (agent: string) => Promise<void>;
  now?: () => number;
};

/**
 * Run one dream. Skips (and changes nothing) when a user request is open, the agent is busy,
 * it has no context, or it answers with nothing. Order matters: the backup lands before the memory file is overwritten.
 */
export async function runDream(
  agent: string,
  deps: DreamDeps,
  reason: DreamReason = "manual",
): Promise<DreamResult> {
  // A dream ends the session. It waits until the user has been answered and nobody is still on that request.
  if (deps.channel.userRequestOpen()) return { status: "skipped", reason: "request" };
  const release = deps.channel.holdForDream(agent);
  if (!release) return { status: "skipped", reason: "busy" };
  try {
    const sent = deps.channel.contextOf(agent);
    if (!sent.live) return { status: "skipped", reason: "no context" };
    const [before, notepadBefore] = await Promise.all([
      readMemory(deps.root, agent),
      readMemory(deps.root, agent, "notepad"),
    ]);
    // A thread that is no longer open will not need its notes again, so Dream folds them in and archives them.
    const open = new Set(
      foldThreads(deps.channel.history())
        .filter((thread) => thread.status === "open")
        .map((thread) => thread.id),
    );
    const closedIds = (await listThreadNotes(deps.root, agent)).filter((id) => !open.has(id));
    const closed = await Promise.all(
      closedIds.map(async (id) => ({ id, text: await readMemory(deps.root, agent, "thread", id) })),
    );
    const reply = splitDream(
      await deps.ask(agent, dreamPrompt(agent, { memory: before, notepad: notepadBefore, threads: closed })),
    );
    const after = capText(reply.memory, "memory");
    if (after.length < MEMORY_MIN_CHARS) return { status: "skipped", reason: "empty reply" };
    const notepadAfter = reply.notepad === undefined ? undefined : capText(reply.notepad, "notepad");

    const at = deps.now?.() ?? Date.now();
    const stamp = new Date(at).toISOString().replace(/[:.]/g, "-");
    const backup = path.join(".lilac", "dreams", agent, stamp);
    const dir = path.join(deps.root, backup);
    await mkdir(dir, { recursive: true });
    const beforeTokens = contextTokens(sent);
    await Promise.all([
      writeFile(path.join(dir, "memory-before.md"), before),
      // The notepad is backed up only when this dream touches it or there is something to lose.
      ...(notepadBefore || notepadAfter !== undefined
        ? [writeFile(path.join(dir, "notepad-before.md"), notepadBefore)]
        : []),
      writeFile(path.join(dir, "transcript.md"), transcript(sent.messages)),
      writeFile(
        path.join(dir, "context.json"),
        JSON.stringify({ ...sent, messages: sent.messages.length }, null, 2),
      ),
    ]);
    await rewriteMemory(deps.root, { agent, scope: "memory" }, after, at);
    await writeFile(path.join(dir, "memory-after.md"), `${after}\n`);
    if (notepadAfter !== undefined) {
      await rewriteMemory(deps.root, { agent, scope: "notepad" }, notepadAfter, at);
      await writeFile(path.join(dir, "notepad-after.md"), `${notepadAfter}\n`);
    }
    // Only a dream that succeeded archives the notes, and the backup keeps them.
    for (const { id } of closed)
      await moveMemory(deps.root, { agent, scope: "thread", name: id }, path.join(dir, "threads"));

    deps.channel.pruneContext(agent);
    await deps.drop(agent);

    const record: DreamRecord = {
      at,
      reason,
      backup,
      beforeTokens,
      afterTokens: estimateTokens(
        sent.profile +
          sent.rules +
          sent.style +
          sent.summary +
          sent.tasks +
          after +
          (notepadAfter ?? notepadBefore),
      ),
    };
    await writeDreams(deps.root, { ...(await readDreams(deps.root)), [agent]: record });
    return { status: "dreamed", record };
  } finally {
    release();
  }
}

/** Put the memory and notepad a dream replaced back. The pruned conversation stays in the channel log and the backup. */
export async function restoreDream(root: string, agent: string, backup: string) {
  const dir = path.resolve(root, backup);
  if (!dir.startsWith(path.join(path.resolve(root), ".lilac", "dreams", agent) + path.sep))
    throw new Error("not a backup of this agent");
  await rewriteMemory(
    root,
    { agent, scope: "memory" },
    await readFile(path.join(dir, "memory-before.md"), "utf8"),
  );
  const notepad = await readFile(path.join(dir, "notepad-before.md"), "utf8").catch(() => undefined);
  if (notepad !== undefined) await rewriteMemory(root, { agent, scope: "notepad" }, notepad);
}
