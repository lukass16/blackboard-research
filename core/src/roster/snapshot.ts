import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseToml } from "smol-toml";
import { writeRosterToml } from "../channel/edit-agent.js";
import { rosterFromConfig } from "../channel/roster.js";
import { formatProfile, parseProfile, profileDir, profilePath } from "../profiles/store.js";
import type { ProjectConfig } from "../project.js";
import type { RosterSnapshot } from "../protocol.js";
import { appSkillsDir, installSkill, parseSkillRef, readSkill } from "../skills/library.js";
import { isShippedSkill, validateSkillText } from "../skills/skills.js";

/**
 * A team as one value. `readSnapshot` turns the project's files into a snapshot, `applySnapshot` turns a
 * snapshot back into files, and `snapshotHash` says whether two teams are the same. The project's files
 * (`lilac.toml`, `.lilac/profiles/`) stay the only place the running team is read from.
 */

/** A roster holds 1 to this many agents. The platform enforces the same limit. */
export const ROSTER_MAX_AGENTS = 24;

const tomlFile = (root: string) => path.join(root, "lilac.toml");

/** The project's team as a snapshot. Same files in, same snapshot out. */
export async function readSnapshot(root: string, appDir = appSkillsDir()): Promise<RosterSnapshot> {
  const toml = await readFile(tomlFile(root), "utf8").catch(() => "");
  const members = rosterFromConfig(parseToml(toml) as ProjectConfig);

  const refs = new Set<string>();
  const agents = [];
  for (const member of members) {
    const text = await readFile(profilePath(root, member.name), "utf8").catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      },
    );
    const parsed = text === undefined ? undefined : parseProfile(text);
    for (const ref of parsed?.skills ?? []) refs.add(ref);
    // Rewritten in the stable on-disk form, so the same team always has the same text and hash.
    agents.push({ member, profile: parsed ? formatProfile(parsed) : "" });
  }

  // Skills that ship with Lilac are in every install already. The others travel as their SKILL.md.
  const skills: Record<string, string> = {};
  for (const ref of [...refs].sort()) {
    const { scope, name } = parseSkillRef(ref);
    if (scope === "project" && (await isShippedSkill(name))) continue;
    const skill = await readSkill(root, scope, name, appDir).catch(() => undefined);
    if (skill?.text) skills[ref] = skill.markdown;
  }
  return { agents, ...(Object.keys(skills).length === 0 ? {} : { skills }) };
}

/** Refuse a snapshot that could not run, in one sentence, before anything is written. */
export function checkSnapshot(snapshot: RosterSnapshot) {
  if (snapshot.agents.length < 1 || snapshot.agents.length > ROSTER_MAX_AGENTS)
    throw new Error(`a roster has 1 to ${ROSTER_MAX_AGENTS} agents`);
  const members = rosterFromConfig({ agent: snapshot.agents.map((agent) => agent.member) });
  for (const agent of snapshot.agents) {
    if (agent.profile.trim()) parseProfile(agent.profile);
  }
  for (const [ref, markdown] of Object.entries(snapshot.skills ?? {}))
    validateSkillText(markdown, parseSkillRef(ref).name);
  return members;
}

/**
 * Make the project's files say this team. The snapshot is checked first, and a bad one writes nothing.
 * Running it again changes nothing, so a crash half way is finished by running it again.
 * A skill the project already has is kept as it is. A profile of an agent that left is removed.
 */
export async function applySnapshot(root: string, snapshot: RosterSnapshot, appDir = appSkillsDir()) {
  const members = checkSnapshot(snapshot);

  for (const [ref, markdown] of Object.entries(snapshot.skills ?? {})) {
    const { scope, name } = parseSkillRef(ref);
    await installSkill(root, scope, name, markdown, appDir);
  }

  const keep = new Set<string>();
  for (const { member, profile } of snapshot.agents) {
    const file = profilePath(root, member.name);
    keep.add(path.basename(file));
    if (!profile.trim()) {
      await rm(file, { force: true });
      continue;
    }
    const text = formatProfile(parseProfile(profile));
    if ((await readFile(file, "utf8").catch(() => undefined)) === text) continue;
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
  }
  for (const entry of await readdir(profileDir(root)).catch(() => [])) {
    if (entry.endsWith(".md") && !keep.has(entry)) await rm(path.join(profileDir(root), entry));
  }

  const before = await readFile(tomlFile(root), "utf8").catch(() => "");
  const after = writeRosterToml(before, members);
  if (after !== before) await writeFile(tomlFile(root), after);
}

/** SHA-256 of the snapshot with keys sorted, so a copy that went through a database hashes the same. */
export function snapshotHash(snapshot: RosterSnapshot): string {
  return createHash("sha256").update(canonicalJson(snapshot)).digest("hex");
}

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const fields = Object.entries(value)
      .filter(([, field]) => field !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, field]) => `${JSON.stringify(key)}:${canonicalJson(field)}`);
    return `{${fields.join(",")}}`;
  }
  return JSON.stringify(value);
}
