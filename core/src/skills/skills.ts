import { cp, lstat, mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import { parse as parseYaml } from "yaml";
import { splitFrontmatter } from "../frontmatter.js";
import type { Skill } from "../protocol.js";

/**
 * Skills: folders with a `SKILL.md` (the open Agent Skills format) that teach an agent a procedure.
 * The lab's copy lives in `.lilac/skills/<name>/`, committed, so every machine and agent sees the same text.
 * Neither Claude Code nor OpenCode reads that path, but both read `.claude/skills/`, so each session
 * symlinks the lab's skills there. One copy, no drift. `.lilac/skills.lock` records where each came from.
 * The app library and the Claude, Codex, and agents folders are listed in `library.ts`.
 */

export const SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const SKILL_NAME_MAX = 64;
const DESCRIPTION_MAX = 1024;

// Skills that ship with lilac, in this package. A project gets a copy the first time it opens.
const FIRST_PARTY = fileURLToPath(new URL("../../skills/", import.meta.url));

/** One entry of `.lilac/skills.lock`: where a skill came from, so it can be re-fetched and audited. */
export type LockEntry = { source: string; commit?: string; license?: string; removed?: boolean };
export type Lock = Record<string, LockEntry>;

export const skillsDir = (root: string) => path.join(root, ".lilac", "skills");

/** A skill that ships in this package. Deleting it records `removed` so the next session does not copy it back. */
export async function isShippedSkill(name: string): Promise<boolean> {
  return lstat(path.join(FIRST_PARTY, name, "SKILL.md")).then(
    () => true,
    () => false,
  );
}
const lockFile = (root: string) => path.join(root, ".lilac", "skills.lock");
const linksDir = (root: string) => path.join(root, ".claude", "skills");

export async function readLock(root: string): Promise<Lock> {
  const text = await readFile(lockFile(root), "utf8").catch(() => "");
  // structuredClone: the TOML parser returns objects with no prototype.
  return structuredClone((parseToml(text) as { skills?: Lock }).skills ?? {});
}

export async function writeLock(root: string, lock: Lock) {
  const sorted = Object.fromEntries(Object.entries(lock).sort(([a], [b]) => a.localeCompare(b)));
  await mkdir(path.dirname(lockFile(root)), { recursive: true });
  await writeFile(lockFile(root), stringifyToml({ skills: sorted }));
}

/**
 * Read and check one skill folder. Throws what is wrong in one sentence. Fields lilac does not know
 * stay in the file untouched; `warnings` lists the ones an agent may ignore.
 */
export async function validateSkill(
  dir: string,
): Promise<{ skill: Omit<Skill, "source" | "scope">; warnings: string[] }> {
  const text = await readFile(path.join(dir, "SKILL.md"), "utf8").catch(() => {
    throw new Error("no SKILL.md");
  });
  return validateSkillText(text, path.basename(dir));
}

/** The same check on a `SKILL.md` text, for a skill that is not on disk yet. `folder` is the name it will live under. */
export function validateSkillText(
  text: string,
  folder: string,
): { skill: Omit<Skill, "source" | "scope">; warnings: string[] } {
  const header = splitFrontmatter(text)
    .frontmatter.replace(/^---\n/, "")
    .replace(/\n---\n?$/, "");
  const fields = (header ? parseYaml(header) : undefined) as Record<string, unknown> | undefined;
  if (!fields || typeof fields !== "object") throw new Error("SKILL.md has no frontmatter");

  const { name, description, license } = fields;
  if (typeof name !== "string" || !SKILL_NAME.test(name) || name.length > SKILL_NAME_MAX)
    throw new Error(`name must be lowercase words joined by hyphens, at most ${SKILL_NAME_MAX} characters`);
  if (name !== folder) throw new Error(`name "${name}" must equal the folder "${folder}"`);
  if (typeof description !== "string" || !description.trim()) throw new Error("description is required");
  if (description.length > DESCRIPTION_MAX)
    throw new Error(`description is over ${DESCRIPTION_MAX} characters`);

  const warnings: string[] = [];
  // Claude-specific and experimental: OpenCode ignores it.
  if ("allowed-tools" in fields) warnings.push("allowed-tools is Claude-only and experimental");
  return {
    skill: {
      name,
      description: description.trim(),
      license: typeof license === "string" ? license : undefined,
    },
    warnings,
  };
}

/** Every skill in `.lilac/skills/`, with its source from the lock. A broken one is listed with its error. */
export async function listSkills(root: string): Promise<Skill[]> {
  const [entries, lock] = await Promise.all([
    readdir(skillsDir(root), { withFileTypes: true }).catch(() => []),
    readLock(root),
  ]);
  const skills = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map(async (entry): Promise<Skill> => {
        const source = lock[entry.name]?.source ?? "local";
        try {
          return {
            ...(await validateSkill(path.join(skillsDir(root), entry.name))).skill,
            source,
            scope: "project",
          };
        } catch (error) {
          return {
            name: entry.name,
            description: "",
            source,
            scope: "project",
            error: (error as Error).message,
          };
        }
      }),
  );
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Make the project's skills visible to agents, and return them. Runs at session start, so a
 * skill added by `lilac skills add` is live the next time an agent starts.
 */
export async function syncSkills(root: string): Promise<Skill[]> {
  await seedFirstParty(root);
  const skills = await listSkills(root);
  const loaded = skills.filter((skill) => !skill.error);
  await linkSkills(
    root,
    loaded.map((skill) => skill.name),
  );
  return skills;
}

/** Copy a skill that ships with lilac into the project, unless the lab already has a folder by that name. */
async function seedFirstParty(root: string) {
  const lock = await readLock(root);
  let seeded = false;
  for (const entry of await readdir(FIRST_PARTY, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    // A skill the lab deleted stays deleted. The lock remembers that; the folder does not.
    if (lock[entry.name]?.removed) continue;
    const target = path.join(skillsDir(root), entry.name);
    if (
      await lstat(target).then(
        () => true,
        () => false,
      )
    )
      continue;
    await mkdir(skillsDir(root), { recursive: true });
    await cp(path.join(FIRST_PARTY, entry.name), target, { recursive: true });
    lock[entry.name] = { source: "lilac", license: (await validateSkill(target)).skill.license };
    seeded = true;
  }
  if (seeded) await writeLock(root, lock);
}

const MANAGED = "# Symlinks made by lilac from .lilac/skills. Edit the skills there.";

/**
 * Symlink each skill into `.claude/skills/`. A folder lilac did not make is left alone, so a user's
 * own skills survive. The `.gitignore` there lists exactly the links lilac owns, so the project's
 * own `.gitignore` is not touched.
 */
async function linkSkills(root: string, names: string[]) {
  const dir = linksDir(root);
  await mkdir(dir, { recursive: true });
  const owned = (await readFile(path.join(dir, ".gitignore"), "utf8").catch(() => ""))
    .split("\n")
    .filter((line) => line && !line.startsWith("#") && line !== ".gitignore");

  // A skill removed from the lab's folder loses its link.
  for (const stale of owned.filter((name) => !names.includes(name))) {
    const link = path.join(dir, stale);
    if ((await lstat(link).catch(() => undefined))?.isSymbolicLink()) await rm(link);
  }

  const linked: string[] = [];
  for (const name of names) {
    const link = path.join(dir, name);
    const target = path.relative(dir, path.join(skillsDir(root), name));
    const existing = await lstat(link).catch(() => undefined);
    // Someone else's folder or link: leave it, and do not claim it in the ignore file.
    if (existing && !(existing.isSymbolicLink() && owned.includes(name))) continue;
    if (existing) await rm(link);
    await symlink(target, link, "dir");
    linked.push(name);
  }
  // The file ignores itself too, so nothing here ever shows up in git.
  await writeFile(path.join(dir, ".gitignore"), `${MANAGED}\n.gitignore\n${linked.join("\n")}\n`);
}
