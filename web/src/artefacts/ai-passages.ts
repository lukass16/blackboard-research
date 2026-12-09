import type { AiPassage } from "@lilac/artefact-viewer";

/**
 * The AI-written passages Pangram found in a graph row's artefact. An agent stores them in the row's
 * `pangram_passages` meta as JSON, `[{ "text": "...", "score": 0.97 }]`, score being the AI likelihood.
 * Anything malformed is dropped, so a bad entry never hides the rest.
 */
export function readAiPassages(meta: Record<string, unknown> | undefined): AiPassage[] {
  const raw = meta?.pangram_passages;
  if (typeof raw !== "string") return [];
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.flatMap((entry: { text?: unknown; score?: unknown } | null) =>
      typeof entry?.text === "string" &&
      entry.text.trim() &&
      typeof entry.score === "number" &&
      Number.isFinite(entry.score)
        ? [{ text: entry.text, score: Math.min(1, Math.max(0, entry.score)) }]
        : [],
    );
  } catch {
    return [];
  }
}
