import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { normalizeGraphs } from "../profiles/graphs.js";
import {
  type BriefProposal,
  codeword,
  type Question,
  type ReviewVerdict,
  type TaskLimit,
  type TasksState,
  type TrackedTask,
  type TrackedTaskKind,
  type TrackedTaskProposal,
} from "../protocol.js";
import { BRIEF_CHANGES_MAX, BRIEF_WHY_MAX, changesPersonParts, checkBrief, mergeBrief } from "./brief.js";
import { checkCode, codeFromText, isCodeword } from "./code.js";
import { fromLegacy } from "./legacy.js";
import { checkReport } from "./report.js";
import { findSimilar } from "./similar.js";

/** The tasks of one project, one JSON file. Tracked by git, so the history travels with the project. */
export const TASKS_FILE = path.join(".lilac", "tasks.json");
// Where drafts of this feature saved the same thing. Read when `TASKS_FILE` is missing, never written.
const DRAFT_FILE = path.join(".lilac", "intents.json");

// Limits on what is written. A task is one plain sentence, so the table stays readable.
export const TEXT_MIN = 8;
export const TEXT_MAX = 280;
export const METRIC_MAX = 120;
export const REPORT_MAX = 300;
export const VERDICT_MAX = 2_000;
// A root is level 1.
export const MAX_DEPTH = 6;

/**
 * What an agent may add on its own. A person has none of these limits, but everyone stops at `MAX_DEPTH`.
 * They turn "split the goal into tiny pieces" into a refusal instead of a flood of proposals.
 */
export const AGENT_LIMITS = {
  text: 200,
  // A root is level 1.
  depth: 3,
  openChildren: 5,
  pendingEach: 3,
  pendingTotal: 8,
};

/**
 * What is saved: the state the UI sees, plus the texts a person dismissed (so an agent cannot file them again)
 * and the research questions already turned into tasks (so a deleted task does not come back).
 */
export type TasksFile = TasksState & { dismissed: string[]; imported: string[] };

type NewTask = {
  kind: TrackedTaskKind;
  text: string;
  code?: string;
  parent?: string;
  metric?: string;
  // The accepted brief it starts with, and who wrote it.
  brief?: string;
  by?: string;
  graphs?: string[];
};

/**
 * The forest of tasks and the proposals waiting on a person, in memory, saved after every change.
 * A person writes tasks. Agents propose. Status is never stored: only `completedAt` is.
 */
export class Tasks {
  // The save or exclusive work that runs last. The next one starts after it.
  private tail: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly file: TasksFile,
    private readonly save: (file: TasksFile) => Promise<void> | void,
    private readonly now: () => number = Date.now,
  ) {}

  state(): TasksState {
    return structuredClone({ tasks: this.file.tasks, proposals: this.file.proposals });
  }

  /** Lookup by code, for resolving a `$code` reference. */
  get(code: string): TrackedTask | undefined {
    const task = this.file.tasks.find((other) => other.code === code);
    return task && structuredClone(task);
  }

  async create(input: NewTask): Promise<TrackedTask> {
    return this.persist(this.add(input));
  }

  /** Edit the sentence, the metric, or the codeword (`rename`). The kind and the parent never change. */
  async update(input: {
    code: string;
    rename?: string;
    text?: string;
    metric?: string;
    graphs?: string[];
    limit?: TaskLimit | null;
  }): Promise<TrackedTask> {
    const task = this.find(input.code);
    if (input.text !== undefined) task.text = checkText(input.text, task.kind);
    if (input.rename?.trim() && checkCode(input.rename) !== task.code) {
      const code = this.newCode(task.text, task.kind, input.rename);
      // The tasks below and the proposals about the task point at the codeword.
      for (const other of this.file.tasks) if (other.parent === task.code) other.parent = code;
      for (const proposal of this.file.proposals) {
        if (proposal.type === "done" && proposal.code === task.code) proposal.code = code;
        if (proposal.type === "new" && proposal.parent === task.code) proposal.parent = code;
      }
      task.code = code;
    }
    if (input.metric !== undefined) {
      if (input.metric.trim()) task.metric = checkLine(input.metric, "A metric", METRIC_MAX);
      else delete task.metric;
    }
    if (input.graphs !== undefined) {
      const graphs = normalizeGraphs(input.graphs);
      if (graphs.length > 0) task.graphs = graphs;
      else delete task.graphs;
    }
    if (input.limit === null) delete task.limit;
    else if (input.limit) task.limit = checkLimit(input.limit);
    return this.persist(task);
  }

  /**
   * A person closes a task. Tasks below that are already complete stay as they are. Open ones are never
   * closed silently: without `cascade` this refuses and names them, and with it they complete too.
   */
  async complete(input: { code: string; outcome?: string; cascade?: boolean }): Promise<TrackedTask> {
    const task = this.find(input.code);
    if (task.completedAt) throw new Error(`${codeword(task.code)} is already complete`);
    const open = this.below(task.code).filter((other) => !other.completedAt);
    if (open.length > 0 && !input.cascade)
      throw new Error(
        `${codeword(task.code)} still has ${open.length} open task${open.length === 1 ? "" : "s"} below it: ${open.map((other) => codeword(other.code)).join(", ")}. Complete them too, or leave ${codeword(task.code)} open.`,
      );
    const at = this.now();
    for (const other of open) {
      other.completedAt = at;
      other.outcome = `Completed with ${codeword(task.code)}`;
    }
    task.completedAt = at;
    // A proposal to complete something that is now complete has nothing left to ask. Nor does a waiting brief.
    const closed = new Set([task.code, ...open.map((other) => other.code)]);
    for (const other of [task, ...open]) delete other.briefProposal;
    this.file.proposals = this.file.proposals.filter(
      (proposal) => proposal.type !== "done" || !closed.has(proposal.code),
    );
    const outcome = input.outcome?.trim();
    if (outcome) task.outcome = checkLine(outcome, "An outcome", TEXT_MAX);
    else delete task.outcome;
    return this.persist(task);
  }

  /** Back to open. The parent must be open too, so no open task sits under a complete one. */
  async reopen(code: string): Promise<TrackedTask> {
    const task = this.find(code);
    if (!task.completedAt) throw new Error(`${codeword(code)} is not complete`);
    if (task.parent && this.find(task.parent).completedAt)
      throw new Error(`Reopen ${codeword(task.parent)} first. It is the parent of ${codeword(code)}.`);
    delete task.completedAt;
    delete task.outcome;
    return this.persist(task);
  }

  /** Only a leaf goes, so deleting never orphans a task. */
  async remove(code: string): Promise<null> {
    const task = this.find(code);
    if (this.below(code).length > 0)
      throw new Error(`${codeword(code)} has tasks below it. Delete those first.`);
    this.file.tasks = this.file.tasks.filter((other) => other !== task);
    // Proposals about a task that is gone have nowhere to land.
    this.file.proposals = this.file.proposals.filter(
      (proposal) => (proposal.type === "done" ? proposal.code : proposal.parent) !== code,
    );
    await this.write();
    return null;
  }

  /** A person puts an agent on an open task. `members` is who is in the channel now. The agent learns on its next turn. */
  async assign(input: { code: string; agent: string }, members: readonly string[]): Promise<TrackedTask> {
    const task = this.find(input.code);
    if (!members.includes(input.agent)) throw new Error(`No agent ${input.agent}`);
    if (task.completedAt) throw new Error(`${codeword(task.code)} is complete. Reopen it first.`);
    if (!task.agents.includes(input.agent)) task.agents.push(input.agent);
    return this.persist(task);
  }

  /** Take an agent off. Any name works, so one that left the channel can still be taken off. */
  async unassign(input: { code: string; agent: string }): Promise<TrackedTask> {
    const task = this.find(input.code);
    task.agents = task.agents.filter((agent) => agent !== input.agent);
    return this.persist(task);
  }

  /** One sentence on how the task is going. The reporting agent joins the task. */
  async report(input: { code: string; text: string; agent?: string }): Promise<TrackedTask> {
    const task = this.find(input.code);
    if (task.completedAt) throw new Error(`${codeword(task.code)} is complete. Ask a person to reopen it.`);
    const text = checkLine(input.text, "A report", REPORT_MAX);
    task.reports.push({ at: this.now(), ...(input.agent ? { agent: input.agent } : {}), text });
    if (input.agent && !task.agents.includes(input.agent)) task.agents.push(input.agent);
    return this.persist(task);
  }

  /**
   * The research report of an open question: its output, for a person to read. Writing again replaces it,
   * and the writing agent joins the task.
   */
  async writeReport(input: { code: string; text: string; agent?: string }): Promise<TrackedTask> {
    const task = this.find(input.code);
    if (task.kind !== "question")
      throw new Error(`${codeword(task.code)} is a goal. Only a question has a research report.`);
    if (task.completedAt) throw new Error(`${codeword(task.code)} is complete. Ask a person to reopen it.`);
    task.researchReport = {
      at: this.now(),
      ...(input.agent ? { agent: input.agent } : {}),
      text: checkReport(input.text),
    };
    // A verdict is on the report it read, so a new report starts unreviewed.
    delete task.review;
    if (input.agent && !task.agents.includes(input.agent)) task.agents.push(input.agent);
    return this.persist(task);
  }

  /** The checker's or the critic's verdict on the report as it stands. */
  async writeReview(input: {
    code: string;
    role: "check" | "critic";
    by: string;
    model?: string;
    verdict: ReviewVerdict;
    text: string;
  }): Promise<TrackedTask> {
    const task = this.find(input.code);
    if (!task.researchReport) throw new Error(`${codeword(task.code)} has no report to review`);
    const text = input.text.trim();
    if (!text) throw new Error("A verdict needs its reasons");
    if (text.length > VERDICT_MAX) throw new Error(`A verdict is at most ${VERDICT_MAX} characters`);
    task.review = {
      ...task.review,
      [input.role]: {
        at: this.now(),
        by: input.by,
        ...(input.model ? { model: input.model } : {}),
        verdict: input.verdict,
        text,
      },
    };
    return this.persist(task);
  }

  /**
   * Save the brief of an open task. A person's text is the brief at once. An agent's first brief waits for a
   * person, and so does its change to the first three parts, but its change to Known so far and Watch for
   * is saved at once. Work goes on with the accepted text. Each saved change leaves one line in the log.
   */
  async writeBrief(input: {
    code: string;
    text: string;
    why?: string;
    agent?: string;
  }): Promise<TrackedTask> {
    const task = this.openTask(input.code);
    const text = checkBrief(input.text);
    const { agent } = input;
    // A person's edit needs no reason. An agent's change always says why.
    const why = checkLine(
      input.why?.trim() || (agent ? "" : task.brief ? "Edited" : "First brief"),
      "The reason",
      BRIEF_WHY_MAX,
    );
    if (!agent) {
      this.saveBrief(task, text, undefined, why);
      delete task.briefProposal;
    } else if (!task.brief) {
      task.briefProposal = { at: this.now(), by: agent, text, why };
    } else {
      this.saveBrief(task, mergeBrief(task.brief.text, text), agent, why);
      if (changesPersonParts(task.brief.text, text))
        task.briefProposal = { at: this.now(), by: agent, text, why };
    }
    if (agent && !task.agents.includes(agent)) task.agents.push(agent);
    return this.persist(task);
  }

  /** A person accepts the waiting brief as written, or with their own `text`. Parts agents changed meanwhile stay. */
  async acceptBrief(input: { code: string; text?: string }): Promise<TrackedTask> {
    const task = this.openTask(input.code);
    const proposal = this.briefProposal(task);
    const text = input.text
      ? checkBrief(input.text)
      : task.brief
        ? mergeBrief(proposal.text, task.brief.text)
        : proposal.text;
    this.saveBrief(task, text, input.text ? undefined : proposal.by, proposal.why);
    delete task.briefProposal;
    return this.persist(task);
  }

  async dismissBrief(code: string): Promise<TrackedTask> {
    const task = this.openTask(code);
    this.briefProposal(task);
    delete task.briefProposal;
    return this.persist(task);
  }

  /**
   * An agent suggests a new task, or that a task is done. It waits for a person.
   * `AGENT_LIMITS`, the near-copy check, and the dismissed list keep agents from flooding the table.
   */
  async propose(
    input:
      | {
          type: "new";
          kind: TrackedTaskKind;
          code?: string;
          text: string;
          parent?: string;
          metric?: string;
          brief?: string;
          graphs?: string[];
          by: string;
        }
      | { type: "done"; code: string; outcome: string; by: string },
  ): Promise<{ id: string; note: string }> {
    const { proposals } = this.file;
    if (proposals.filter((proposal) => proposal.by === input.by).length >= AGENT_LIMITS.pendingEach)
      throw new Error(
        `You already have ${AGENT_LIMITS.pendingEach} proposals waiting. Wait for a person to review them.`,
      );
    if (proposals.length >= AGENT_LIMITS.pendingTotal)
      throw new Error("Too many proposals are waiting for review. Try again later.");
    const base = { id: randomUUID().slice(0, 8), by: input.by, at: this.now() };
    if (input.type === "done") {
      const task = this.find(input.code);
      if (task.completedAt) throw new Error(`${codeword(task.code)} is already complete`);
      if (proposals.some((proposal) => proposal.type === "done" && proposal.code === task.code))
        throw new Error(`A proposal to complete ${codeword(task.code)} is already waiting`);
      // The output of a question is its report, so there is nothing to accept before it is written.
      if (task.kind === "question" && !task.researchReport)
        throw new Error(
          `${codeword(task.code)} is a question, and its answer is a research report. Write it with write_report first.`,
        );
      const outcome = checkLine(input.outcome, "An outcome", TEXT_MAX);
      proposals.push({ ...base, type: "done", code: task.code, outcome });
    } else {
      const text = checkText(input.text, input.kind, AGENT_LIMITS.text);
      const metric = input.metric?.trim() ? checkLine(input.metric, "A metric", METRIC_MAX) : undefined;
      const brief = input.brief === undefined ? undefined : checkBrief(input.brief);
      if (input.parent !== undefined) this.checkAgentParent(input.parent);
      const graphs = normalizeGraphs(input.graphs ?? []);
      const clash = findSimilar(text, [
        ...this.file.tasks.map((task) => ({ text: task.text, source: codeword(task.code) })),
        ...proposals.flatMap((proposal) =>
          proposal.type === "new" ? [{ text: proposal.text, source: "a waiting proposal" }] : [],
        ),
        ...this.file.dismissed.map((dismissed) => ({ text: dismissed, source: "a dismissed proposal" })),
      ]);
      if (clash) throw new Error(`This is close to ${clash.source}: "${clash.text}". Do not repeat it.`);
      proposals.push({
        ...base,
        type: "new",
        kind: input.kind,
        // The agent names the task. A person can change the codeword once the task exists.
        code: this.newCode(text, input.kind, input.code),
        text,
        ...(input.parent ? { parent: input.parent } : {}),
        ...(metric ? { metric } : {}),
        ...(brief ? { brief } : {}),
        ...(graphs.length > 0 ? { graphs } : {}),
      });
    }
    await this.write();
    return { id: base.id, note: "Waiting for a person to accept it." };
  }

  /** A person says yes. A `new` proposal becomes a task. A `done` one completes it, with the usual cascade rule. */
  async accept(input: { id: string; outcome?: string; cascade?: boolean }): Promise<TrackedTask> {
    const proposal = this.findProposal(input.id);
    if (proposal.type === "done")
      return this.complete({
        code: proposal.code,
        outcome: input.outcome ?? proposal.outcome,
        cascade: input.cascade,
      });
    // The proposal leaves the list first, so its codeword is free for the task.
    const waiting = this.file.proposals;
    this.file.proposals = waiting.filter((other) => other !== proposal);
    try {
      return await this.persist(this.add(proposal));
    } catch (refusal) {
      // The parent was completed or deleted in the meantime. The proposal stays, with the plain message.
      this.file.proposals = waiting;
      throw refusal;
    }
  }

  /** A person says no. A `new` text is remembered, so an agent cannot file it again. */
  async dismiss(id: string): Promise<null> {
    const proposal = this.findProposal(id);
    this.file.proposals = this.file.proposals.filter((other) => other !== proposal);
    if (proposal.type === "new") this.file.dismissed.push(proposal.text);
    await this.write();
    return null;
  }

  /**
   * Research questions become question tasks, once each. The task keeps the question's id as `research`, so the
   * branch `q/<id>` stays its work log, and takes the summary as its text, as written. Its codeword is the id
   * when that is one, or else made from the summary. A question already answered or abandoned arrives complete.
   * A question's `derived` list puts those questions below it, unless one already has a parent or the link
   * would loop. A second call, or a deleted task, changes nothing.
   */
  async importQuestions(questions: readonly Question[]) {
    const unseen = questions.filter((question) => !this.file.imported.includes(question.id));
    if (unseen.length === 0) return;
    const taskOf = (id: string) => this.file.tasks.find((task) => task.research === id);
    // A person's question with that codeword and no work log yet is the same question: it takes the branch.
    for (const { id } of unseen) {
      const same = this.file.tasks.find((task) => task.code === id && task.kind === "question");
      if (same && !same.research) same.research = id;
    }
    // A question a task already has is seen, and the task stays as it is.
    const fresh = unseen.filter((question) => !taskOf(question.id));
    this.file.imported.push(...unseen.map((question) => question.id));
    for (const question of fresh) {
      const closed = question.status !== "open";
      this.file.tasks.push({
        code: this.newCode(
          question.summary,
          "question",
          isCodeword(question.id) && !this.taken(question.id) ? question.id : undefined,
        ),
        kind: "question",
        text: question.summary,
        research: question.id,
        agents: [],
        createdAt: this.now(),
        reports: [],
        ...(closed
          ? { completedAt: this.now(), outcome: question.status === "answered" ? "Answered" : "Abandoned" }
          : {}),
      });
    }
    for (const question of questions) {
      const parent = taskOf(question.id);
      for (const id of question.derived) {
        const child = taskOf(id);
        if (!child || !parent || child.parent || !fresh.some((other) => other.id === id)) continue;
        if (child === parent || this.below(child.code).includes(parent)) continue;
        child.parent = parent.code;
      }
    }
    await this.write();
  }

  /**
   * An open question task with `research` set: the id whose branch `q/<id>` is its work log. The first call
   * names it after the codeword, and it stays when the codeword changes.
   */
  async linkResearch(code: string): Promise<TrackedTask & { research: string }> {
    const task = this.file.tasks.find((other) => other.code === code);
    if (task?.kind !== "question" || task.completedAt)
      throw new Error(`${code} is not an open question. Propose the question first, a person accepts it.`);
    if (!task.research) {
      task.research = task.code;
      await this.write();
    }
    return structuredClone({ ...task, research: task.research });
  }

  /** Validate and append a task without saving, so `accept` can drop its proposal in the same save. */
  private add(input: NewTask): TrackedTask {
    const text = checkText(input.text, input.kind);
    const metric = input.metric?.trim() ? checkLine(input.metric, "A metric", METRIC_MAX) : undefined;
    const brief = input.brief === undefined ? undefined : checkBrief(input.brief);
    if (input.parent !== undefined) this.openParent(input.parent);
    const graphs = normalizeGraphs(input.graphs ?? []);
    const task: TrackedTask = {
      code: this.newCode(text, input.kind, input.code),
      kind: input.kind,
      text,
      ...(input.parent ? { parent: input.parent } : {}),
      ...(metric ? { metric } : {}),
      ...(graphs.length > 0 ? { graphs } : {}),
      agents: [],
      createdAt: this.now(),
      reports: [],
    };
    if (brief) this.saveBrief(task, brief, input.by, "First brief");
    this.file.tasks.push(task);
    return task;
  }

  /** Replace the brief and log why. The same text again changes and logs nothing. */
  private saveBrief(task: TrackedTask, text: string, by: string | undefined, why: string) {
    if (task.brief?.text === text) return;
    const at = this.now();
    task.brief = { at, ...(by ? { by } : {}), text };
    task.briefChanges = [...(task.briefChanges ?? []), { at, ...(by ? { by } : {}), why }].slice(
      -BRIEF_CHANGES_MAX,
    );
  }

  private briefProposal(task: TrackedTask): BriefProposal {
    if (!task.briefProposal) throw new Error(`No brief is waiting on ${codeword(task.code)}`);
    return task.briefProposal;
  }

  /** An open task, for a change that a complete task does not take. */
  private openTask(code: string): TrackedTask {
    const task = this.find(code);
    if (task.completedAt) throw new Error(`${codeword(task.code)} is complete. Ask a person to reopen it.`);
    return task;
  }

  /** The parent of a new task: it must exist, be open, and leave room for one more level. */
  private openParent(code: string): TrackedTask {
    const parent = this.find(code);
    if (parent.completedAt) throw new Error(`${codeword(code)} is complete. Reopen it first.`);
    if (this.depth(parent) >= MAX_DEPTH)
      throw new Error(
        `Tasks nest at most ${MAX_DEPTH} levels deep, and ${codeword(code)} is on level ${MAX_DEPTH}.`,
      );
    return parent;
  }

  /** An agent's task stays shallow and joins a parent that is not crowded, counting proposals waiting for it. */
  private checkAgentParent(code: string) {
    const parent = this.openParent(code);
    if (this.depth(parent) >= AGENT_LIMITS.depth)
      throw new Error(
        `Agents add tasks at most ${AGENT_LIMITS.depth} levels deep. Report progress on ${codeword(code)} instead.`,
      );
    const crowd =
      this.file.tasks.filter((task) => task.parent === code && !task.completedAt).length +
      this.file.proposals.filter((proposal) => proposal.type === "new" && proposal.parent === code).length;
    if (crowd >= AGENT_LIMITS.openChildren)
      throw new Error(
        `${codeword(code)} already has ${AGENT_LIMITS.openChildren} open tasks below it. Do not add more.`,
      );
  }

  /**
   * The codeword of a new or renamed task: the one given, which must be free, or one made from the sentence.
   * Complete tasks keep theirs, so an old `$code` in the channel never means a new task.
   */
  private newCode(text: string, kind: TrackedTaskKind, given?: string): string {
    if (!given?.trim()) return codeFromText(text, kind, (code) => this.taken(code));
    const code = checkCode(given);
    if (this.taken(code)) throw new Error(`${codeword(code)} is taken. Pick another codeword.`);
    return code;
  }

  /**
   * A codeword in use. A proposal that waits holds its own, so accepting it never finds the word gone. A work
   * log keeps its name when its task is renamed, so that name is not free either.
   */
  private taken(code: string): boolean {
    return (
      this.file.tasks.some((task) => task.code === code || task.research === code) ||
      this.file.proposals.some((proposal) => proposal.type === "new" && proposal.code === code)
    );
  }

  private find(code: string): TrackedTask {
    const task = this.file.tasks.find((other) => other.code === code);
    if (!task) throw new Error(`No task ${code}`);
    return task;
  }

  private findProposal(id: string): TrackedTaskProposal {
    const proposal = this.file.proposals.find((other) => other.id === id);
    if (!proposal) throw new Error(`No proposal ${id}`);
    return proposal;
  }

  /** Level of a task: a root is 1. */
  private depth(task: TrackedTask): number {
    return task.parent ? 1 + this.depth(this.find(task.parent)) : 1;
  }

  /** Every task under `code`, at any depth. */
  private below(code: string): TrackedTask[] {
    const children = this.file.tasks.filter((task) => task.parent === code);
    return children.flatMap((child) => [child, ...this.below(child.code)]);
  }

  private async persist(task: TrackedTask): Promise<TrackedTask> {
    await this.write();
    return structuredClone(task);
  }

  /**
   * Run `work` when no save is in flight, and keep later saves waiting until it ends. A branch switch runs
   * in here: it puts the file aside and back, and a save in between would be lost. `work` must not wait for a
   * save of this store, which would wait for `work`.
   */
  exclusive<T>(work: () => Promise<T>): Promise<T> {
    const done = this.tail.then(work);
    this.tail = done.catch(() => {});
    return done;
  }

  /** Save a snapshot, so a change made while the write waits or is in flight is not half written. Saves run in order. */
  private write() {
    const snapshot = structuredClone(this.file);
    return this.exclusive(async () => this.save(snapshot));
  }
}

/** One plain sentence on what is wanted. Steps belong nowhere here, so lists and code are refused. */
function checkText(text: string, kind: TrackedTaskKind, max = TEXT_MAX): string {
  const line = checkLine(text, "A task", max);
  if (line.length < TEXT_MIN) throw new Error("A task needs a few words");
  if (/^([-*+]|\d+[.)]|\[[ x]\])\s/i.test(line) || line.includes("`"))
    throw new Error("Write one plain sentence, with no list and no code.");
  if (kind === "question" && !line.endsWith("?")) throw new Error("A question ends with ?");
  if (kind === "goal" && line.endsWith("?"))
    throw new Error("A goal is something to do, so it does not end with ?. Make it a question instead.");
  return line;
}

function checkLine(text: string, label: string, max: number): string {
  const line = text.trim();
  if (!line) throw new Error(`${label} is empty`);
  if (/[\r\n]/.test(line)) throw new Error(`${label} is one line`);
  if (line.length > max) throw new Error(`${label} is at most ${max} characters`);
  return line;
}

/** Each limit a person sets is a positive number. A limit left out stays the default. */
function checkLimit(limit: TaskLimit): TaskLimit {
  for (const [name, value] of Object.entries(limit))
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0)
      throw new Error(`The ${name} limit is a positive number`);
  return { ...limit };
}

/** Read `.lilac/tasks.json` and keep it current. A missing or torn file is an empty forest. An older file is read once (`fromLegacy`). */
export async function openTasks(root: string, onChange: (state: TasksState) => void): Promise<Tasks> {
  const file = path.join(root, TASKS_FILE);
  let saved: TasksFile = { tasks: [], proposals: [], dismissed: [], imported: [] };
  try {
    const text = await readFile(file, "utf8").catch(() => readFile(path.join(root, DRAFT_FILE), "utf8"));
    const parsed = fromLegacy(JSON.parse(text));
    if (parsed && typeof parsed === "object" && Array.isArray((parsed as TasksFile).tasks))
      saved = { ...saved, ...(parsed as TasksFile) };
  } catch {
    // A missing file is a new project. A crash can leave a partial one, and starting empty beats refusing to open.
  }
  const tasks: Tasks = new Tasks(saved, async (next) => {
    await mkdir(path.dirname(file), { recursive: true });
    // Written beside the file, then renamed, so a crash never leaves half a file.
    await writeFile(`${file}.tmp`, JSON.stringify(next, null, 2));
    await rename(`${file}.tmp`, file);
    onChange(tasks.state());
  });
  return tasks;
}
