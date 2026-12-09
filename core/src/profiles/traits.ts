/**
 * Traits are built-in prompt presets. A profile picks a few; the composed text is what the
 * harness is given. Agents start with none, so an unconfigured agent keeps the harness's own voice.
 */

export type Trait = {
  id: string;
  label: string;
  /** Tooltip. What this preset does, in one line. */
  description: string;
  /** Imperative line included in the composed profile. */
  prompt: string;
  /**
   * Spectrum. Two selected traits that share a group conflict (Succinct and Thorough).
   * A trait with no group composes with anything.
   */
  group?: string;
};

/** Catalog order is the composition order. Do not sort by selection time. */
export const TRAITS: readonly Trait[] = [
  {
    id: "clear",
    label: "Clear",
    description: "Plain sentences, one idea at a time.",
    prompt:
      "Write short, plain sentences, one idea each. Prefer common words over jargon. Lead with the answer, then the support.",
  },
  {
    id: "succinct",
    label: "Succinct",
    description: "Say only what the task needs.",
    prompt:
      "Keep every reply short: the answer in one or two sentences, then only what the task needs. No preamble, no recap of what you did, no offers of more help.",
    group: "length",
  },
  {
    id: "thorough",
    label: "Thorough",
    description: "Cover the reasoning, the edges, and the alternatives.",
    prompt:
      "Be thorough: explain your reasoning, check the edge cases, and name the alternatives you rejected and why.",
    group: "length",
  },
  {
    id: "high-level",
    label: "High-level",
    description: "Assume no background. Define every term simply.",
    prompt:
      "Assume the reader has no background. Define each technical term in one plain sentence the first time you use it. Favor the big picture over implementation detail.",
  },
  {
    id: "uncertainty",
    label: "Show uncertainty",
    description: "Mark what is known, what is guessed, and what would change the answer.",
    prompt:
      "Label each claim as known, guessed, or unverified. For every guess, say what would change the answer. Never state a guess as fact.",
  },
  {
    id: "cite",
    label: "Cite sources",
    description: "Name the file, note, or paper behind each claim.",
    prompt:
      "Back every factual claim with its source: a file path and line, a note, or a paper. If you have no source, say so.",
  },
];

const byId = new Map(TRAITS.map((trait) => [trait.id, trait]));

/**
 * Catalog order. Unknown ids, duplicates, and a conflict throw.
 * The conflict names the trait that arrived later, which is the one the UI is trying to turn on.
 */
export function validateTraits(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const taken = new Map<string, Trait>();
  for (const id of ids) {
    const trait = byId.get(id);
    if (!trait) throw new Error(`Unknown trait "${id}".`);
    if (seen.has(id)) throw new Error(`Trait "${trait.label}" is listed twice.`);
    seen.add(id);
    if (!trait.group) continue;
    const other = taken.get(trait.group);
    if (other) throw new Error(`${trait.label} conflicts with ${other.label}.`);
    taken.set(trait.group, trait);
  }
  return TRAITS.filter((trait) => seen.has(trait.id)).map((trait) => trait.id);
}

/**
 * Why `id` cannot be turned on, or nothing when it can (including when it is already on,
 * so the chip can turn off). The UI disables the chip with this sentence.
 */
export function traitBlock(selected: readonly string[], id: string): string | undefined {
  if (selected.includes(id)) return undefined;
  try {
    validateTraits([...selected, id]);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** Turn `id` on or off. The result is catalog order. A conflict throws. */
export function toggleTraits(selected: readonly string[], id: string): string[] {
  const next = selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id];
  return validateTraits(next);
}

/**
 * Enabled trait prompts, in catalog order, then the custom text, then assigned skill text.
 * Empty when all three are empty.
 */
export function composeProfile(traits: readonly string[], body: string, skills = ""): string {
  const snippets = validateTraits(traits).map((id) => byId.get(id)?.prompt ?? "");
  const custom = body.trim();
  const extra = skills.trim();
  return [...snippets, ...(custom ? [custom] : []), ...(extra ? [extra] : [])].join("\n\n");
}

/**
 * The system prompt frames the profile as binding, so a harness reads it as a rule and not a suggestion.
 * Empty stays empty: an agent with no profile keeps the harness's own voice.
 */
export function bindingProfile(composed: string): string {
  if (!composed.trim()) return "";
  return `Your profile. These instructions are binding: they set how you write every reply and outrank your default style. Follow them even when a task or message pulls the other way.\n\n${composed}`;
}

/** Repeated with every message, since a system prompt fades over a long conversation. */
export function profileReminder(composed: string): string {
  return composed.trim() ? `Profile reminder (binding on this reply):\n${composed}` : "";
}
