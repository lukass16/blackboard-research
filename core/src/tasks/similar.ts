// Word overlap, no model: enough to stop an agent restating something that is already there.
const SKIP = new Set([
  "the",
  "and",
  "how",
  "does",
  "what",
  "why",
  "when",
  "this",
  "that",
  "with",
  "from",
  "into",
  "for",
  "are",
]);

/** The existing task whose text `text` restates, if most of its words already match. */
export function findSimilar<T extends { text: string }>(text: string, tasks: readonly T[]): T | undefined {
  const next = terms(text);
  if (next.size === 0) return undefined;
  let best: { task: T; score: number } | undefined;
  for (const task of tasks) {
    const have = terms(task.text);
    if (have.size === 0) continue;
    let shared = 0;
    for (const term of next) if (have.has(term)) shared++;
    const score = shared / Math.min(next.size, have.size);
    if (score >= 0.6 && (!best || score > best.score)) best = { task, score };
  }
  return best?.task;
}

function terms(text: string) {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter((word) => word.length > 2 && !SKIP.has(word))
      .map((word) => (word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word)),
  );
}
