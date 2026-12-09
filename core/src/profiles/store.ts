import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { splitFrontmatter } from "../frontmatter.js";
import { assignedSkillText, normalizeSkills } from "../skills/library.js";
import { assignedGraphText, normalizeGraphs } from "./graphs.js";
import { composeProfile, validateTraits } from "./traits.js";

/**
 * One agent's standing instructions. `traits` are catalog ids. `skills` are `project/<name>` or `app/<name>`.
 * `graphs` are names of the project's reading graphs assigned to this agent alone.
 * `ste` is the ASD-STE100 switch. Absent means the role default, so a missing file can stay missing.
 */
export type ProfileFile = {
  traits: string[];
  skills: string[];
  graphs?: string[];
  body: string;
  ste?: boolean;
};

// Roster names are a single token. The file name is that token, so a `..` cannot escape the folder.
const AGENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** `.lilac/profiles/<agent>.md`. Shared, like the rules file: not the worktree's copy. */
export function profilePath(root: string, agent: string): string {
  if (!AGENT.test(agent)) throw new Error(`agent name "${agent}" cannot be a profile file`);
  return path.join(root, ".lilac", "profiles", `${agent}.md`);
}

/** The directory the channel names so an agent edits the shared file, not its worktree copy. */
export function profileDir(root: string): string {
  return path.join(root, ".lilac", "profiles");
}

/**
 * Parse a profile markdown file. Missing `traits` means none. A conflict or an unknown id throws,
 * so a bad edit is refused instead of injected.
 */
export function parseProfile(markdown: string): ProfileFile {
  const split = splitFrontmatter(markdown);
  const header = split.frontmatter.replace(/^---\n/, "").replace(/\n---\n?$/, "");
  let traits: string[] = [];
  let skills: string[] = [];
  let graphs: string[] = [];
  let ste: boolean | undefined;
  if (header.trim()) {
    const fields = parseYaml(header) as unknown;
    if (!fields || typeof fields !== "object" || Array.isArray(fields))
      throw new Error("profile frontmatter is not a map");
    const raw = (fields as { traits?: unknown; skills?: unknown }).traits;
    if (raw !== undefined) {
      if (!Array.isArray(raw) || raw.some((item) => typeof item !== "string"))
        throw new Error("traits must be a list of trait ids");
      traits = validateTraits(raw);
    }
    const listed = (fields as { skills?: unknown }).skills;
    if (listed !== undefined) {
      if (!Array.isArray(listed) || listed.some((item) => typeof item !== "string"))
        throw new Error("skills must be a list of project/<name> or app/<name>");
      skills = normalizeSkills(listed);
    }
    const assigned = (fields as { graphs?: unknown }).graphs;
    if (assigned !== undefined) {
      if (!Array.isArray(assigned) || assigned.some((item) => typeof item !== "string"))
        throw new Error("graphs must be a list of graph names");
      graphs = normalizeGraphs(assigned);
    }
    const rawSte = (fields as { ste?: unknown }).ste;
    if (rawSte !== undefined && typeof rawSte !== "boolean") throw new Error("ste must be true or false");
    ste = rawSte;
  }
  return {
    traits,
    skills,
    ...(graphs.length === 0 ? {} : { graphs }),
    body: split.body.replace(/^\n/, "").replace(/\s+$/, ""),
    ...(ste === undefined ? {} : { ste }),
  };
}

/** Stable on-disk form. Traits are rewritten in catalog order. An empty skill list is omitted. */
export function formatProfile(profile: ProfileFile): string {
  const traits = validateTraits(profile.traits);
  const skills = normalizeSkills(profile.skills);
  const graphs = normalizeGraphs(profile.graphs ?? []);
  const lines = [
    ...(traits.length === 0 ? ["traits: []"] : ["traits:", ...traits.map((id) => `  - ${id}`)]),
    ...(skills.length === 0 ? [] : ["skills:", ...skills.map((ref) => `  - ${ref}`)]),
    ...(graphs.length === 0 ? [] : ["graphs:", ...graphs.map((name) => `  - ${name}`)]),
  ];
  // Explicit false must stay on disk. A missing file is the coordinator default (on).
  if (profile.ste !== undefined) lines.push(`ste: ${profile.ste}`);
  const body = profile.body.replace(/^\n+/, "").replace(/\s+$/, "");
  const header = `---\n${lines.join("\n")}\n---\n`;
  return body ? `${header}\n${body}\n` : header;
}

/** Missing file is an empty profile (no traits, no custom text). */
export async function readProfile(root: string, agent: string): Promise<ProfileFile> {
  const text = await readFile(profilePath(root, agent), "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (text === undefined) return { traits: [], skills: [], body: "" };
  return parseProfile(text);
}

/**
 * Composed instructions. A missing file is empty. A bad file throws, so the caller can skip it.
 * Assigned skill text follows the custom text. `appDir` is the app library. The default is the config dir.
 */
export async function composedProfile(root: string, agent: string, appDir?: string): Promise<string> {
  const stored = await readProfile(root, agent);
  const skills = await assignedSkillText(root, stored.skills, appDir);
  const graphs = await assignedGraphText(root, stored.graphs ?? [], appDir);
  return composeProfile(stored.traits, stored.body, [skills, graphs].filter(Boolean).join("\n\n"));
}

/**
 * Write the file, or delete it when nothing is set.
 * An explicit `ste` keeps the file even with no traits: a missing file means the role default.
 */
export async function writeProfile(root: string, agent: string, profile: ProfileFile): Promise<void> {
  const file = profilePath(root, agent);
  const traits = validateTraits(profile.traits);
  const skills = normalizeSkills(profile.skills);
  const graphs = normalizeGraphs(profile.graphs ?? []);
  const body = profile.body.replace(/\s+$/, "");
  if (
    traits.length === 0 &&
    skills.length === 0 &&
    graphs.length === 0 &&
    !body.trim() &&
    profile.ste === undefined
  ) {
    await rm(file, { force: true });
    return;
  }
  await mkdir(path.dirname(file), { recursive: true });
  const ste = profile.ste === undefined ? {} : { ste: profile.ste };
  await writeFile(file, formatProfile({ traits, skills, graphs, body, ...ste }));
}
