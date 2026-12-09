import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Keys } from "./keys.js";
import { fetchKeyInfo, type KeyInfo } from "./openrouter.js";

/** `[budget]` in `lilac.toml`. */
export type BudgetConfig = { max_usd?: number };

/** What the project has spent through OpenRouter, and its cap. The trace and the UI show this. */
export type SpendStatus = {
  spentUsd: number;
  maxUsd?: number;
  // OpenRouter's own cap on the key, when it has one. This one cannot be overrun mid-turn.
  keyLimitRemainingUsd?: number | null;
};

/**
 * Per-project spend through OpenRouter, measured as growth of the key's `usage` (credits are USD).
 * The first reading is a baseline. Each later reading adds the growth, and the total is saved in
 * `.lilac/spend.json`, so a restart keeps it. Other use of the same key in between counts too.
 * The cap is checked before each turn, so one turn can overshoot it; the key's own limit on
 * openrouter.ai is the hard stop.
 */
export class Spend {
  private lastUsage?: number;
  private spentUsd?: number;
  // Readings run one at a time, so two agents finishing together never count the same growth twice.
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly root: string,
    private readonly keys: Keys,
    private readonly maxUsd?: number,
    private readonly fetchInfo: (key: string) => Promise<KeyInfo> = fetchKeyInfo,
  ) {}

  private get file() {
    return path.join(this.root, ".lilac", "spend.json");
  }

  /** Take a reading and return the total. Without an OpenRouter key there is nothing to read. */
  read(): Promise<SpendStatus | undefined> {
    const reading = this.queue.then(() => this.measure());
    this.queue = reading.catch(() => {});
    return reading;
  }

  /** Before a turn: refuse once the project is at its cap. */
  async guard() {
    const status = await this.read();
    if (status && this.maxUsd !== undefined && status.spentUsd >= this.maxUsd) {
      throw new Error(
        `Budget reached: $${status.spentUsd.toFixed(4)} of $${this.maxUsd} spent. Raise [budget] max_usd to continue.`,
      );
    }
    return status;
  }

  private async measure(): Promise<SpendStatus | undefined> {
    const found = await this.keys.find("openrouter");
    if (!found) return;
    const info = await this.fetchInfo(found.key);
    this.spentUsd ??= await readFile(this.file, "utf8").then(
      (text) => JSON.parse(text).spentUsd as number,
      () => 0,
    );
    if (this.lastUsage !== undefined) this.spentUsd += Math.max(0, info.usage - this.lastUsage);
    this.lastUsage = info.usage;
    await mkdir(path.dirname(this.file), { recursive: true });
    await writeFile(this.file, `${JSON.stringify({ spentUsd: this.spentUsd })}\n`);
    return { spentUsd: this.spentUsd, maxUsd: this.maxUsd, keyLimitRemainingUsd: info.limitRemaining };
  }
}
