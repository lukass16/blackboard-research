import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AgentNode } from "../../protocol.js";
import type { Trace } from "../../trace.js";
import { claudeCode } from "./claude.js";
import { codex } from "./codex.js";
import { type AgentRunEvent, clip, SubagentDetector } from "./detector.js";
import { openCode } from "./opencode.js";

/**
 * The agent tree: who is working, who they started, and what each is doing. It is built from the
 * trace, so the orchestrator does not know it exists. A `prompt` opens an agent's turn (the root), the
 * detectors read that turn's `update`s for subagents, and `delegate` hangs the callee's turn under
 * the caller. The whole tree is saved to `.lilac/agent-tree.json`, so a restarted core still shows it.
 */

// Nodes reach the UI and the disk at most this often, however fast an agent streams.
const FLUSH_MS = 250;
const MAX_TOOLS = 100;
const DESCRIPTION_CHARS = 100;
const PROMPT_CHARS = 600;
const ACTIVITY_CHARS = 120;
const RESULT_CHARS = 400;

export const TREE_FILE = path.join(".lilac", "agent-tree.json");

/** The saved tree, or nothing when the file is missing or unreadable. */
async function readTree(file: string): Promise<AgentNode[]> {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** One agent's turn in progress. */
type Turn = { root: string; detector: SubagentDetector; nodes: Set<string> };

export class AgentTree {
  private readonly turns = new Map<string, Turn>();
  // A delegate's turn goes under the caller's root. The delegate trace entry is followed by the callee's prompt.
  private readonly callers = new Map<string, string>();
  private readonly dirty = new Set<string>();
  private timer: NodeJS.Timeout | undefined;
  private writing: Promise<void> = Promise.resolve();

  private constructor(
    private readonly file: string,
    private readonly nodes: Map<string, AgentNode>,
    private readonly onChange: (nodes: AgentNode[]) => void,
  ) {}

  /** Load the saved tree and follow the trace from here on. */
  static async open(root: string, trace: Trace, onChange: (nodes: AgentNode[]) => void) {
    const file = path.join(root, TREE_FILE);
    const saved = await readTree(file);
    // A node still running was cut off by the core stopping.
    const nodes = new Map(
      saved.map((node) => [
        node.id,
        node.status === "running"
          ? {
              ...node,
              status: "failed" as const,
              endedAt: Date.now(),
              result: "interrupted: the core stopped",
            }
          : node,
      ]),
    );
    const tree = new AgentTree(file, nodes, onChange);
    trace.subscribe((event) => {
      if (event.kind === "delegate") {
        const caller = tree.turns.get(event.agent);
        if (caller) tree.callers.set(event.to, caller.root);
      } else if (event.kind === "prompt") tree.startTurn(event.agent, event.text);
      else if (event.kind === "update") tree.observe(event.agent, event.update);
      else if (event.kind === "stop")
        tree.endTurn(event.agent, event.stopReason === "end_turn" ? "done" : "failed", event.stopReason);
      else if (event.kind === "error") tree.endTurn(event.agent, "failed", event.message);
    });
    return tree;
  }

  list() {
    return [...this.nodes.values()];
  }

  /** Send changed nodes to the UI and save the tree now. Resolves once the file is written. */
  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    const changed = [...this.dirty].flatMap((id) => structuredClone(this.nodes.get(id)) ?? []);
    this.dirty.clear();
    if (changed.length > 0) {
      this.onChange(changed);
      this.writing = this.writing.then(() => this.save());
    }
    return this.writing;
  }

  private startTurn(agent: string, prompt: string) {
    this.endTurn(agent, "failed", "superseded by a new prompt");
    const root = `turn-${randomUUID()}`;
    const detector = new SubagentDetector([claudeCode, codex, openCode]);
    this.turns.set(agent, { root, detector, nodes: new Set() });
    this.nodes.set(root, {
      id: root,
      parent: this.callers.get(agent) ?? null,
      agent,
      kind: "turn",
      type: agent,
      description: clip(prompt, DESCRIPTION_CHARS),
      prompt: clip(prompt, PROMPT_CHARS),
      status: "running",
      activity: "",
      startedAt: Date.now(),
      tools: [],
    });
    this.callers.delete(agent);
    this.touch(root);
  }

  private observe(agent: string, update: Parameters<SubagentDetector["detect"]>[0]) {
    const turn = this.turns.get(agent);
    if (!turn) return;
    // Subagent ids are tool call ids, which an agent may reuse in another turn, so they are scoped to the turn.
    const scoped = (id?: string) => (id ? `${turn.root}/${id}` : turn.root);
    for (const event of turn.detector.detect(update)) this.apply(turn, agent, event, scoped);
  }

  private apply(turn: Turn, agent: string, event: AgentRunEvent, scoped: (id?: string) => string) {
    const id = scoped(event.id);
    if (event.kind === "started") {
      const node = this.nodes.get(id) ?? this.addSubagent(turn, agent, id, scoped(event.parent));
      if (event.type) node.type = event.type;
      if (event.description) node.description = clip(event.description, DESCRIPTION_CHARS);
      if (event.prompt) node.prompt = clip(event.prompt, PROMPT_CHARS);
      // Spawning is what the parent is doing, until its own next tool call or message.
      const parent = node.parent ? this.nodes.get(node.parent) : undefined;
      const spawned = event.description || event.type;
      if (parent && spawned) parent.activity = clip(spawned, ACTIVITY_CHARS);
      if (parent) this.touch(parent.id);
      this.touch(id);
      return;
    }
    const node = this.nodes.get(id);
    if (!node) return;
    if (event.kind === "activity") {
      if (event.text) node.activity = clip(event.text, ACTIVITY_CHARS);
      const { tool } = event;
      if (tool) {
        const at = node.tools.findIndex((known) => known.id === tool.id);
        if (at >= 0) node.tools[at] = tool;
        else node.tools = [...node.tools, tool].slice(-MAX_TOOLS);
      }
    } else if (node.status === "running") {
      this.finish(node, event.status, event.result);
    }
    this.touch(id);
  }

  private addSubagent(turn: Turn, agent: string, id: string, parent: string) {
    const node: AgentNode = {
      id,
      parent,
      agent,
      kind: "subagent",
      type: "subagent",
      description: "",
      prompt: "",
      status: "running",
      activity: "",
      startedAt: Date.now(),
      tools: [],
    };
    this.nodes.set(id, node);
    turn.nodes.add(id);
    return node;
  }

  /** The turn is over: its root ends as told, and a subagent that never reported ends as failed. */
  private endTurn(agent: string, status: "done" | "failed", result: string) {
    const turn = this.turns.get(agent);
    if (!turn) return;
    this.turns.delete(agent);
    for (const id of [turn.root, ...turn.nodes]) {
      const node = this.nodes.get(id);
      if (node?.status !== "running") continue;
      if (id === turn.root) this.finish(node, status, status === "done" ? "" : result);
      else this.finish(node, "failed", "ended without a result");
      this.touch(id);
    }
  }

  private finish(node: AgentNode, status: "done" | "failed", result: string) {
    node.status = status;
    node.endedAt = Date.now();
    node.result = clip(result, RESULT_CHARS) || undefined;
  }

  private touch(id: string) {
    this.dirty.add(id);
    this.timer ??= setTimeout(() => void this.flush(), FLUSH_MS).unref();
  }

  // Written whole, through a rename, so a crash never leaves half a file. Best effort: the live tree is in memory.
  private async save() {
    try {
      await mkdir(path.dirname(this.file), { recursive: true });
      await writeFile(`${this.file}.tmp`, JSON.stringify(this.list()));
      await rename(`${this.file}.tmp`, this.file);
    } catch (error) {
      console.error("could not save the agent tree:", error);
    }
  }
}
