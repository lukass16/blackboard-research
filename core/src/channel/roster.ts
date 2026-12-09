import { HARNESS_EFFORT } from "../agents/effort.js";
import type { ProjectConfig } from "../project.js";
import { EFFORTS, type Effort, type Harness, type RosterMember, unusedAgentColor } from "../protocol.js";
import { agentSlug } from "./worktrees.js";

/** One `@` token: a letter, then letters, digits, `_`, or `-`. Spaces and punctuation would not route. */
const MENTION_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/;

/** The roster when `lilac.toml` has no `[[agent]]` tables. Exactly one coordinator. */
export const DEFAULT_ROSTER: readonly RosterMember[] = [
  { name: "Lead", role: "Coordinator", harness: "claude-code", color: "#e6e6e6", coordinator: true },
  { name: "Theory", role: "Theory", harness: "codex", color: "#8eb4d4", coordinator: false },
  { name: "Numerics", role: "Numerics", harness: "claude-code", color: "#9cbe9a", coordinator: false },
  { name: "Reviewer", role: "Reviewer", harness: "codex", color: "#d4a58a", coordinator: false },
  // Runs check_report in a literature sweep. Remove this line to drop it from the default team.
  { name: "Checker", role: "Checker", harness: "claude-code", color: "#c9b36a", coordinator: false },
];

const HARNESSES = new Set<Harness>(["claude-code", "codex", "opencode"]);
// These speak on the channel but are not members, so a table cannot take the name.
const RESERVED = new Set(["user", "channel"]);

/** `[[agent]]` rows, or the default roster when the project does not list any. */
export function rosterFromConfig(config: ProjectConfig): RosterMember[] {
  if (!config.agent) return DEFAULT_ROSTER.map((member) => ({ ...member }));
  if (config.agent.length === 0) throw new Error("[[agent]] is empty; the channel needs a coordinator");

  const seen = new Set<string>();
  // The worktree directory is the slug, so Theory_two and Theory-two would share a checkout.
  const slugs = new Map<string, string>();
  const rows = config.agent;
  const members = rows.map((row, index): RosterMember => {
    const name = row.name?.trim() ?? "";
    if (!MENTION_NAME.test(name))
      throw new Error(
        `[[agent]] #${index + 1} name "${name}" must be one @mention: a letter, then letters, digits, "_" or "-"`,
      );
    const key = name.toLowerCase();
    if (RESERVED.has(key)) throw new Error(`[[agent]] name "${name}" is reserved`);
    if (seen.has(key)) throw new Error(`[[agent]] name "${name}" is duplicated`);
    seen.add(key);
    const slug = agentSlug(name);
    const owner = slugs.get(slug);
    if (owner) throw new Error(`[[agent]] name "${name}" shares a worktree with "${owner}"`);
    slugs.set(slug, name);
    if (!row.harness || !HARNESSES.has(row.harness as Harness))
      throw new Error(`[[agent]] "${name}" harness must be claude-code, codex, or opencode`);
    const harness = row.harness as Harness;
    const provider = optionalToken(row.provider, `[[agent]] "${name}" provider`);
    const model = optionalToken(row.model, `[[agent]] "${name}" model`);
    const effort = parseEffort(name, harness, row.effort);
    return {
      name,
      role: row.role?.trim() || name,
      harness,
      ...(provider ? { provider } : {}),
      ...(model ? { model } : {}),
      ...(effort ? { effort } : {}),
      // No color: take the first one nobody before it has, so custom agents stay distinct.
      color: row.color?.trim() || unusedAgentColor(rows.slice(0, index).map((other) => other.color ?? "")),
      coordinator: row.coordinator === true,
    };
  });

  const coordinators = members.filter((member) => member.coordinator);
  if (coordinators.length !== 1)
    throw new Error(`the channel needs exactly one coordinator; found ${coordinators.length}`);
  return members;
}

/** A toml token with no spaces, or nothing when the field was left out. */
function optionalToken(value: string | undefined, label: string) {
  const token = value?.trim() ?? "";
  if (!token) return;
  if (/\s/.test(token)) throw new Error(`${label} cannot contain spaces`);
  return token;
}

/** Absent effort means the harness default. A value the harness cannot use is refused here. */
function parseEffort(name: string, harness: Harness, value: string | undefined): Effort | undefined {
  const effort = value?.trim() ?? "";
  if (!effort) return;
  if (!EFFORTS.includes(effort as Effort))
    throw new Error(`[[agent]] "${name}" effort must be ${EFFORTS.join(", ")}`);
  const allowed = HARNESS_EFFORT[harness];
  if (!allowed.includes(effort as Effort))
    throw new Error(`[[agent]] "${name}" ${harness} effort must be ${allowed.join(", ")}`);
  return effort as Effort;
}
