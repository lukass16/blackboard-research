/**
 * Context providers: small modules that each return one piece of text an agent should see.
 * The registry decides which run for which agent, how much fits, and records every decision.
 */

/**
 * How the text reaches the agent.
 * `system`: appended to the system prompt when the session starts.
 * `prompt`: attached to a turn's prompt, only when it changed since the last send.
 * `native`: the agent loads it itself (skills); lilac prepares it and counts its size.
 */
export type Placement = "system" | "prompt" | "native";

export type ContextItem = {
  text: string;
  // Where the content lives, for a `prompt` resource block. Defaults to `lilac://context/<name>`.
  uri?: string;
  // Extra facts for the trace, such as the skill names behind a skills index.
  meta?: Record<string, unknown>;
};

export interface ContextProvider {
  // The key in `lilac.toml` and in trace events.
  name: string;
  placement: Placement;
  /**
   * The text for this agent right now, or nothing when there is nothing to say. `budget` is the tokens
   * still free in this injection; a provider with a long tail (notes, a list) shortens itself to fit.
   */
  provide(agent: string, budget: number): Promise<ContextItem | undefined>;
}

// Close enough for a budget, and free: English and Markdown average about four characters a token.
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);
