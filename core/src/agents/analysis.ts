import { estimateTokens } from "../context/provider.js";
import type {
  AgentAnalysis,
  AgentSkill,
  ChannelMessage,
  ContextCategory,
  DreamRecord,
  Harness,
} from "../protocol.js";

/** What the channel engine remembers it sent one member (see `Channel.contextOf`). */
export type SentContext = {
  live: boolean;
  profile: string;
  rules: string;
  style: string;
  summary: string;
  tasks: string;
  memory: string;
  notepad: string;
  threadNotes: string;
  messages: ChannelMessage[];
};

/** Known windows by model name; anything else falls back to a guess per harness. */
const WINDOWS: [RegExp, number][] = [
  [/claude/i, 200_000],
  [/gpt-5|codex/i, 400_000],
  [/gemini/i, 1_000_000],
];

/** The model's context window in tokens. `estimated` when the model is not recognised. */
export function contextWindow(harness: Harness, model?: string) {
  const known = WINDOWS.find(([pattern]) => pattern.test(model ?? ""));
  if (known) return { tokens: known[1], estimated: false };
  const byHarness = harness === "codex" ? 400_000 : 200_000;
  return { tokens: byHarness, estimated: true };
}

export type AnalysisInput = {
  agent: string;
  harness: Harness;
  model?: string;
  sent: SentContext;
  /** Assigned skills with the full text the profile carries. Their text is inside `sent.profile`. */
  assigned: { name: string; description: string; text: string }[];
  /** Project skills the harness lists by name and description. */
  available: { name: string; description: string }[];
  busy: boolean;
  lastDream?: DreamRecord;
};

/**
 * Break one agent's context into labelled slices with estimated tokens and shares. Pure: the core
 * gathers the texts, this only counts them. A session that has not started has nothing in context yet.
 */
export function analyzeContext(input: AnalysisInput): AgentAnalysis {
  const { sent, assigned, available } = input;
  const window = contextWindow(input.harness, input.model);
  const assignedTokens = assigned.map((skill) => estimateTokens(skill.text));
  const assignedTotal = assignedTokens.reduce((sum, tokens) => sum + tokens, 0);
  // The skills ride inside the profile text, so they are carved out of it rather than counted twice.
  const profileTokens = Math.max(estimateTokens(sent.profile) - assignedTotal, 0);

  const speakers = new Map<string, number>();
  for (const message of sent.messages) {
    const who = message.from === input.agent ? `${input.agent} (own replies)` : message.from;
    speakers.set(who, (speakers.get(who) ?? 0) + estimateTokens(`${message.from}: ${message.text}`));
  }
  const conversation = [...speakers].map(([label, tokens]) => ({ label, tokens }));

  const skillIndex = available.map((skill) => ({
    label: skill.name,
    tokens: estimateTokens(`${skill.name}: ${skill.description}`),
  }));

  const raw: Omit<ContextCategory, "share">[] = [
    { id: "profile", label: "Profile", tokens: profileTokens },
    {
      id: "assigned-skills",
      label: "Assigned skills",
      tokens: assignedTotal,
      items: assigned.map((skill, i) => ({ label: skill.name, tokens: assignedTokens[i] ?? 0 })),
    },
    {
      id: "skill-index",
      label: "Skill index",
      tokens: skillIndex.reduce((sum, item) => sum + item.tokens, 0),
      items: skillIndex,
    },
    { id: "rules", label: "Shared rules", tokens: estimateTokens(sent.rules) },
    { id: "style", label: "Writing style", tokens: estimateTokens(sent.style) },
    { id: "summary", label: "Summary", tokens: estimateTokens(sent.summary) },
    { id: "tasks", label: "Tasks", tokens: estimateTokens(sent.tasks) },
    { id: "memory", label: "Memory", tokens: estimateTokens(sent.memory) },
    { id: "notepad", label: "Notepad", tokens: estimateTokens(sent.notepad) },
    { id: "thread-notes", label: "Thread notes", tokens: estimateTokens(sent.threadNotes) },
    {
      id: "conversation",
      label: "Conversation",
      tokens: conversation.reduce((sum, item) => sum + item.tokens, 0),
      items: conversation,
    },
  ];
  // Before the first turn the skill index is the only thing a harness would load on its own.
  const present = sent.live ? raw : raw.filter((category) => category.id === "skill-index");
  const totalTokens = present.reduce((sum, category) => sum + category.tokens, 0);
  const categories = present
    .filter((category) => category.tokens > 0)
    .map((category) => ({ ...category, share: totalTokens > 0 ? category.tokens / totalTokens : 0 }));

  const skills: AgentSkill[] = [
    ...assigned.map((skill, i) => ({
      name: skill.name,
      description: skill.description,
      kind: "assigned" as const,
      tokens: assignedTokens[i] ?? 0,
    })),
    ...available.map((skill, i) => ({
      name: skill.name,
      description: skill.description,
      kind: "available" as const,
      tokens: skillIndex[i]?.tokens ?? 0,
    })),
  ];

  return {
    agent: input.agent,
    harness: input.harness,
    live: sent.live,
    estimated: true,
    totalTokens,
    windowTokens: window.tokens,
    windowEstimated: window.estimated,
    categories,
    skills,
    busy: input.busy,
    ...(input.lastDream ? { lastDream: input.lastDream } : {}),
  };
}
