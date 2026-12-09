import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  type CostState,
  codeword,
  compactTokens,
  type TaskCost,
  type TaskLimit,
  type TrackedTask,
  type Usage,
} from "../protocol.js";

/** What a Task may use before its thread pauses and asks a person. Generous: a research Task may run for a month. */
export const DEFAULT_LIMIT: Required<TaskLimit> = { tokens: 50_000_000, usd: 100, days: 30 };

/** Per-machine totals, from this machine's turns and its API key. */
export const COST_FILE = path.join(".lilac", "cost.json");

type Entry = Usage & {
  /** When the Task's first turn ran, which the day limit counts from. */
  since?: number;
  /** Times a person let the Task go on at its limit. Each adds the limit again. */
  grants: number;
};

type CostFile = {
  project: Usage;
  tasks: Record<string, Entry>;
  /** The key's total spend at the last turn, so the next turn adds only the growth. */
  lastSpentUsd?: number;
};

const empty = (): Usage => ({ tokens: 0, ms: 0, turns: 0 });

/**
 * What each Task and the project have used: tokens, time and turns for every harness, and money when an
 * API key paid. A harness reports no tokens, so tokens are estimated from the text of each turn. Money is the
 * growth of the key's spend since the last turn ended, so Tasks running side by side may swap a share,
 * and the project total stays exact. A plan login adds no money.
 */
export class Cost {
  private constructor(
    private readonly file: CostFile,
    private readonly save: (file: CostFile) => Promise<void>,
    // A person's own limit for a Task, from the Tasks store.
    private readonly limitOf: (code: string) => TaskLimit | undefined,
    // The key's total spend now, or nothing without an API key.
    private readonly measure: () => Promise<number | undefined>,
    private readonly now: () => number,
  ) {}

  /** The totals saved in `root`, or none yet. */
  static async open(
    root: string,
    deps: {
      limitOf: (code: string) => TaskLimit | undefined;
      measure: () => Promise<number | undefined>;
      now?: () => number;
    },
  ) {
    const file = path.join(root, COST_FILE);
    const saved = JSON.parse(await readFile(file, "utf8").catch(() => "{}")) as Partial<CostFile>;
    const loaded: CostFile = {
      project: saved.project ?? empty(),
      tasks: saved.tasks ?? {},
      lastSpentUsd: saved.lastSpentUsd,
    };
    const save = async (next: CostFile) => {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(`${file}.tmp`, `${JSON.stringify(next, null, 2)}\n`);
      await rename(`${file}.tmp`, file);
    };
    return new Cost(loaded, save, deps.limitOf, deps.measure, deps.now ?? Date.now);
  }

  /** Before a turn on a Task: the first reading of the key's spend is the baseline the turn's growth is counted from. */
  async begin() {
    const spent = await this.measure();
    if (spent !== undefined && this.file.lastSpentUsd === undefined) this.file.lastSpentUsd = spent;
  }

  /** After a turn on a Task: add its tokens, its time, and the money the key spent since the last turn. */
  async finish(code: string, turn: { tokens: number; ms: number }) {
    const spent = await this.measure();
    const usd = spent === undefined ? undefined : Math.max(0, spent - (this.file.lastSpentUsd ?? spent));
    if (spent !== undefined) this.file.lastSpentUsd = spent;
    const entry = this.entryOf(code);
    for (const total of [entry, this.file.project]) {
      total.tokens += turn.tokens;
      total.ms += turn.ms;
      total.turns += 1;
      if (usd !== undefined) total.usd = (total.usd ?? 0) + usd;
    }
    await this.save(this.file);
  }

  /** The limit as it stands: the Task's own or the default, once more for each time a person let it go on. */
  limit(code: string): Required<TaskLimit> {
    const base = { ...DEFAULT_LIMIT, ...this.limitOf(code) };
    const times = 1 + (this.file.tasks[code]?.grants ?? 0);
    return { tokens: base.tokens * times, usd: base.usd * times, days: base.days * times };
  }

  /** Why the Task may not take another turn, as one line for a person, or nothing while it is within its limits. */
  reached(code: string): string | undefined {
    const entry = this.file.tasks[code];
    if (!entry) return;
    const limit = this.limit(code);
    const name = codeword(code);
    if (entry.tokens >= limit.tokens)
      return `${name} used ${compactTokens(entry.tokens)} of ${compactTokens(limit.tokens)} tokens.`;
    if (entry.usd !== undefined && entry.usd >= limit.usd)
      return `${name} spent $${entry.usd.toFixed(2)} of $${limit.usd.toFixed(2)}.`;
    const days = entry.since === undefined ? 0 : (this.now() - entry.since) / 86_400_000;
    if (days >= limit.days) return `${name} ran for ${Math.floor(days)} of ${limit.days} days.`;
  }

  /** The Task's totals, started the first time it is counted. */
  private entryOf(code: string) {
    this.file.tasks[code] ??= { ...empty(), grants: 0, since: this.now() };
    return this.file.tasks[code];
  }

  /** A person lets the Task go on: the same amount again. */
  async grant(code: string) {
    const entry = this.entryOf(code);
    entry.grants += 1;
    await this.save(this.file);
  }

  /** The Task's codeword changed. Its totals follow. */
  async rename(from: string, to: string) {
    const entry = this.file.tasks[from];
    if (!entry) return;
    this.file.tasks[to] = entry;
    delete this.file.tasks[from];
    await this.save(this.file);
  }

  /** The numbers for the cost view. A Task that has taken no turn has none. */
  state(tasks: readonly TrackedTask[]): CostState {
    const used = tasks.flatMap((task): Array<[string, TaskCost]> => {
      const entry = this.file.tasks[task.code];
      return entry ? [[task.code, { ...entry, limit: this.limit(task.code) }]] : [];
    });
    return { project: this.file.project, tasks: Object.fromEntries(used), defaults: DEFAULT_LIMIT };
  }
}
