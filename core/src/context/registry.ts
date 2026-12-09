import { createHash } from "node:crypto";
import type { Trace } from "../trace.js";
import { type ContextItem, type ContextProvider, estimateTokens, type Placement } from "./provider.js";

/** `[context]` in `lilac.toml`. Everything is optional; no table means every provider, no budget. */
export type ContextConfig = {
  // Tokens one injection may add (the session start, or one turn).
  budget?: number;
  // Which providers run, in priority order: an earlier one wins when the budget is tight.
  providers?: string[];
  // The same two settings for one agent, replacing the defaults above.
  agents?: Record<string, { budget?: number; providers?: string[] }>;
  // Sources outside the project folder that belong to its context: web pages, `arxiv:<id>`, `doi:<doi>`.
  links?: string[];
};

/** A provider's text that made it into the budget, ready to hand to the agent. */
export type Injection = ContextItem & { provider: string; placement: Placement };

/**
 * Runs the configured providers for an agent, keeps what fits the token budget, and traces
 * every outcome. This is the one place that decides what an agent is shown.
 */
export class ContextRegistry {
  private readonly byName: Map<string, ContextProvider>;
  // Per agent, the hash of each `prompt` text it was last sent, so an unchanged one is not sent twice.
  private readonly sent = new Map<string, Map<string, string>>();

  constructor(
    providers: ContextProvider[],
    private readonly config: ContextConfig,
    private readonly trace: Trace,
  ) {
    this.byName = new Map(providers.map((provider) => [provider.name, provider]));
    // A typo in lilac.toml should stop the core, not silently drop a context.
    const configured = [
      ...(config.providers ?? []),
      ...Object.values(config.agents ?? {}).flatMap((agent) => agent.providers ?? []),
    ];
    for (const name of configured)
      if (!this.byName.has(name))
        throw new Error(`Unknown context provider "${name}". Known: ${[...this.byName.keys()].join(", ")}`);
  }

  /** The agent's providers, in priority order, that deliver by one of `placements`. */
  async compose(agent: string, placements: Placement[]): Promise<Injection[]> {
    const own = this.config.agents?.[agent];
    const names = own?.providers ?? this.config.providers ?? [...this.byName.keys()];
    let remaining = own?.budget ?? this.config.budget ?? Number.POSITIVE_INFINITY;
    const injections: Injection[] = [];

    for (const name of names) {
      const provider = this.byName.get(name);
      if (!provider || !placements.includes(provider.placement)) continue;
      const { placement } = provider;
      let item: ContextItem | undefined;
      try {
        item = await provider.provide(agent, remaining);
      } catch (error) {
        this.trace.record({
          agent,
          kind: "context",
          provider: name,
          placement,
          status: "error",
          reason: String(error),
        });
        continue;
      }
      if (!item) continue;

      const hash = createHash("sha256").update(item.text).digest("hex").slice(0, 12);
      const sent = this.sent.get(agent) ?? new Map<string, string>();
      if (placement === "prompt" && sent.get(name) === hash) continue;

      const tokens = estimateTokens(item.text);
      // A `native` item reaches the agent whether or not it fits, so it is counted, never dropped.
      if (tokens > remaining && placement !== "native") {
        // Dropped whole, so the text never ends mid-sentence. A later, smaller provider may still fit.
        this.trace.record({
          agent,
          kind: "context",
          provider: name,
          placement,
          status: "dropped",
          tokens,
          hash,
          reason: `needs ${tokens} tokens, ${remaining} left`,
        });
        continue;
      }
      remaining = Math.max(remaining - tokens, 0);
      if (placement === "prompt") this.sent.set(agent, sent.set(name, hash));
      this.trace.record({
        agent,
        kind: "context",
        provider: name,
        placement,
        status: "injected",
        tokens,
        hash,
        text: item.text,
        meta: item.meta,
      });
      injections.push({ ...item, provider: name, placement });
    }
    return injections;
  }

  /** The agent's session is gone, so a new one needs its `prompt` contexts again. */
  forget(agent: string) {
    this.sent.delete(agent);
  }
}
