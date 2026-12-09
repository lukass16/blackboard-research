import { cp, lstat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { splitFrontmatter } from "../frontmatter.js";
import { appConfigDir } from "../models/keys.js";
import type { Skill, SkillScope } from "../protocol.js";
import {
  isShippedSkill,
  readLock,
  SKILL_NAME,
  SKILL_NAME_MAX,
  skillsDir,
  syncSkills,
  validateSkill,
  writeLock,
} from "./skills.js";

/**
 * Two libraries, one folder layout: `<name>/SKILL.md`.
 * Project skills live in `.lilac/skills/` and are committed with the lab. The app library lives
 * under the app config dir, so a skill saved there is there for every project. Claude reads
 * `.claude/skills`, Codex reads `.codex/skills`, and both can share `.agents/skills`. Those
 * folders are listed with the project skills. Lilac's own symlinks are not a second copy.
 */

export const appSkillsDir = (env: NodeJS.ProcessEnv = process.env) => path.join(appConfigDir(env), "skills");

const NAME_ERROR = `name must be lowercase words joined by hyphens, at most ${SKILL_NAME_MAX} characters`;

/** What a profile stores: `project/<name>` or `app/<name>`. */
export function skillRef(scope: SkillScope, name: string) {
  return `${scope}/${name}`;
}

/** The profile boundary. A bad ref throws in one sentence. */
export function parseSkillRef(ref: string): { scope: SkillScope; name: string } {
  const match = /^(project|app)\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(ref);
  if (!match || match[2].length > SKILL_NAME_MAX)
    throw new Error(`skill "${ref}" must be project/<name> or app/<name>`);
  return { scope: match[1] as SkillScope, name: match[2] };
}

/** Drop duplicates. Order stays as written. */
export function normalizeSkills(refs: readonly string[]): string[] {
  const seen = new Set<string>();
  const skills: string[] = [];
  for (const ref of refs) {
    const { scope, name } = parseSkillRef(ref);
    const id = skillRef(scope, name);
    if (seen.has(id)) continue;
    seen.add(id);
    skills.push(id);
  }
  return skills;
}

// Lilac's folder wins. The other three are where Claude and Codex already look.
function projectDirs(root: string) {
  return [
    skillsDir(root),
    path.join(root, ".agents", "skills"),
    path.join(root, ".codex", "skills"),
    path.join(root, ".claude", "skills"),
  ];
}

function foundIn(root: string, dir: string) {
  const rel = path.relative(root, dir);
  if (rel === path.join(".claude", "skills")) return "claude";
  if (rel === path.join(".codex", "skills")) return "codex";
  if (rel === path.join(".agents", "skills")) return "agents";
  return "local";
}

function libraryRoot(root: string, scope: SkillScope, appDir: string) {
  return scope === "project" ? skillsDir(root) : appDir;
}

async function locate(root: string, scope: SkillScope, name: string, appDir: string) {
  const dirs = scope === "app" ? [appDir] : projectDirs(root);
  for (const dir of dirs) {
    const folder = path.join(dir, name);
    const stat = await lstat(folder).catch(() => undefined);
    // A symlink is lilac's link into `.claude/skills`, not a second skill.
    if (stat?.isDirectory() && !stat.isSymbolicLink()) return folder;
  }
  return undefined;
}

async function folders(dir: string, seen: Set<string>) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const found: Array<{ name: string; folder: string }> = [];
  for (const entry of entries) {
    // `isDirectory` is false for a symlink, so lilac's links are not listed again. A dot folder
    // (`.proposed`) holds skills agents suggested, not skills.
    if (!entry.isDirectory() || entry.name.startsWith(".") || seen.has(entry.name)) continue;
    seen.add(entry.name);
    found.push({ name: entry.name, folder: path.join(dir, entry.name) });
  }
  return found;
}

async function readFolder(folder: string, name: string, scope: SkillScope, source: string): Promise<Skill> {
  try {
    return { ...(await validateSkill(folder)).skill, source, scope };
  } catch (error) {
    return { name, description: "", source, scope, error: (error as Error).message };
  }
}

/** Project skills, then app skills. The same name in both libraries is two rows. */
export async function listLibrary(root: string, appDir = appSkillsDir()): Promise<Skill[]> {
  const lock = await readLock(root);
  const seen = new Set<string>();
  const skills: Skill[] = [];
  for (const dir of projectDirs(root)) {
    const canonical = path.resolve(dir) === path.resolve(skillsDir(root));
    for (const entry of await folders(dir, seen)) {
      const source = canonical ? (lock[entry.name]?.source ?? "local") : foundIn(root, dir);
      skills.push(await readFolder(entry.folder, entry.name, "project", source));
    }
  }
  for (const entry of await folders(appDir, new Set())) {
    skills.push(await readFolder(entry.folder, entry.name, "app", "app"));
  }
  return skills.sort((a, b) => {
    if (a.scope !== b.scope) return a.scope === "project" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export function skillDocument(name: string, description: string, body: string) {
  const header = stringifyYaml({ name, description: description.trim() }).trimEnd();
  const prose = body.replace(/^\n+/, "").replace(/\s+$/, "");
  return `---\n${header}\n---\n${prose ? `\n${prose}\n` : ""}`;
}

/** The block appended to an agent's profile. */
export function skillPrompt(name: string, description: string, markdown: string) {
  const body = splitFrontmatter(markdown).body.trim();
  const head = `Skill ${name}. ${description}`;
  return body ? `${head}\n\n${body}` : head;
}

/**
 * Put `name` in the library. `fill` creates the folder. A failed check removes it,
 * so a bad skill never stays on disk.
 */
async function place(
  root: string,
  scope: SkillScope,
  appDir: string,
  name: string,
  source: string,
  fill: (dest: string) => Promise<void>,
) {
  if (!SKILL_NAME.test(name) || name.length > SKILL_NAME_MAX) throw new Error(NAME_ERROR);
  if (await locate(root, scope, name, appDir)) throw new Error(`${name} already exists`);
  const dest = path.join(libraryRoot(root, scope, appDir), name);
  await mkdir(path.dirname(dest), { recursive: true });
  let license: string | undefined;
  try {
    await fill(dest);
    license = (await validateSkill(dest)).skill.license;
  } catch (error) {
    await rm(dest, { recursive: true, force: true });
    throw error;
  }
  if (scope === "project") {
    const lock = await readLock(root);
    lock[name] = { source, ...(license ? { license } : {}) };
    await writeLock(root, lock);
  }
}

async function listed(root: string, scope: SkillScope, appDir: string) {
  if (scope === "project") await syncSkills(root);
  return listLibrary(root, appDir);
}

export async function createSkill(
  root: string,
  draft: { name: string; description: string; body: string; scope: SkillScope },
  appDir = appSkillsDir(),
) {
  const name = draft.name.trim();
  await place(root, draft.scope, appDir, name, "local", async (dest) => {
    await mkdir(dest, { recursive: true });
    await writeFile(path.join(dest, "SKILL.md"), skillDocument(name, draft.description, draft.body));
  });
  return listed(root, draft.scope, appDir);
}

function assertOutside(from: string, library: string) {
  const resolved = path.resolve(from);
  const dest = path.resolve(library);
  if (resolved === dest || resolved.startsWith(`${dest}${path.sep}`))
    throw new Error("import a skill from outside that library");
}

async function hasSkillFile(dir: string) {
  return lstat(path.join(dir, "SKILL.md")).then(
    (item) => item.isFile(),
    () => false,
  );
}

/** Copy one skill folder, a `SKILL.md`, or every skill folder inside a directory. */
export async function importSkills(root: string, from: string, scope: SkillScope, appDir = appSkillsDir()) {
  const resolved = path.resolve(root, from);
  assertOutside(resolved, libraryRoot(root, scope, appDir));
  const stat = await lstat(resolved).catch(() => {
    throw new Error(`${from} does not exist`);
  });
  if (stat.isSymbolicLink()) throw new Error("import a skill folder or a SKILL.md file");
  if (stat.isFile()) {
    if (path.basename(resolved) !== "SKILL.md") throw new Error("expected a SKILL.md file or a skill folder");
    await importFile(root, resolved, scope, appDir);
  } else if (stat.isDirectory()) {
    if (await hasSkillFile(resolved)) {
      await importFolder(root, resolved, scope, appDir);
    } else {
      const children = (await readdir(resolved, { withFileTypes: true })).filter((entry) =>
        entry.isDirectory(),
      );
      let imported = 0;
      for (const child of children) {
        const dir = path.join(resolved, child.name);
        if (!(await hasSkillFile(dir))) continue;
        await importFolder(root, dir, scope, appDir);
        imported += 1;
      }
      if (imported === 0) throw new Error("no SKILL.md in that folder");
    }
  } else {
    throw new Error("expected a SKILL.md file or a skill folder");
  }
  return listed(root, scope, appDir);
}

async function importFolder(root: string, from: string, scope: SkillScope, appDir: string) {
  const { skill } = await validateSkill(from);
  await place(root, scope, appDir, skill.name, "local", async (dest) => {
    await cp(from, dest, { recursive: true, dereference: true });
  });
}

async function importFile(root: string, file: string, scope: SkillScope, appDir: string) {
  const parent = path.dirname(file);
  // A SKILL.md that already sits in its skill folder keeps the scripts beside it.
  let folder = false;
  try {
    await validateSkill(parent);
    folder = true;
  } catch {
    folder = false;
  }
  if (folder) {
    await importFolder(root, parent, scope, appDir);
    return;
  }
  const text = await readFile(file, "utf8");
  const name = nameIn(text);
  await place(root, scope, appDir, name, "local", async (dest) => {
    await mkdir(dest, { recursive: true });
    await writeFile(path.join(dest, "SKILL.md"), text.endsWith("\n") ? text : `${text}\n`);
  });
}

function nameIn(markdown: string) {
  const header = splitFrontmatter(markdown)
    .frontmatter.replace(/^---\n/, "")
    .replace(/\n---\n?$/, "");
  if (!header.trim()) throw new Error("SKILL.md has no frontmatter");
  const fields = parseYaml(header) as { name?: unknown };
  const name = fields?.name;
  if (typeof name !== "string" || !SKILL_NAME.test(name) || name.length > SKILL_NAME_MAX)
    throw new Error(NAME_ERROR);
  return name;
}

/** Save a skill into the other library. The original stays. */
export async function copySkill(
  root: string,
  name: string,
  from: SkillScope,
  to: SkillScope,
  appDir = appSkillsDir(),
) {
  if (from === to) throw new Error("choose the other library");
  const src = await locate(root, from, name, appDir);
  if (!src) throw new Error(`${name} is not in the ${from} library`);
  const { skill } = await validateSkill(src);
  await place(root, to, appDir, skill.name, from === "app" ? "app" : "local", async (dest) => {
    await cp(src, dest, { recursive: true, dereference: true });
  });
  return listed(root, to, appDir);
}

/** Write a skill's `SKILL.md` text where `scope` says. A skill already there stays as it is: returns false. */
export async function installSkill(
  root: string,
  scope: SkillScope,
  name: string,
  markdown: string,
  appDir = appSkillsDir(),
  source = "roster",
) {
  if (await locate(root, scope, name, appDir)) return false;
  await place(root, scope, appDir, name, source, async (dest) => {
    await mkdir(dest, { recursive: true });
    await writeFile(path.join(dest, "SKILL.md"), markdown);
  });
  return true;
}

/** Delete one skill folder. A skill that ships with lilac stays gone. */
export async function removeSkill(root: string, name: string, scope: SkillScope, appDir = appSkillsDir()) {
  const src = await locate(root, scope, name, appDir);
  if (!src) throw new Error(`${name} is not in the ${scope} library`);
  await rm(src, { recursive: true });
  if (scope === "project") {
    const lock = await readLock(root);
    const stillThere = await lstat(path.join(skillsDir(root), name)).then(
      () => true,
      () => false,
    );
    if (!stillThere) {
      if ((await isShippedSkill(name)) || lock[name]?.source === "lilac")
        lock[name] = { source: "lilac", removed: true };
      else delete lock[name];
      await writeLock(root, lock);
    }
    await syncSkills(root);
  }
  return listLibrary(root, appDir);
}

export async function readSkill(root: string, scope: SkillScope, name: string, appDir = appSkillsDir()) {
  const dir = await locate(root, scope, name, appDir);
  if (!dir) throw new Error(`${name} is not in the ${scope} library`);
  const markdown = await readFile(path.join(dir, "SKILL.md"), "utf8").catch(() => {
    throw new Error("no SKILL.md");
  });
  try {
    const { skill } = await validateSkill(dir);
    return {
      name: skill.name,
      scope,
      description: skill.description,
      markdown,
      text: skillPrompt(skill.name, skill.description, markdown),
    };
  } catch (error) {
    return { name, scope, description: "", markdown, text: "", error: (error as Error).message };
  }
}

/** Prompt text for the skills a profile names. A missing or broken skill is left out. */
export async function assignedSkillText(root: string, refs: readonly string[], appDir = appSkillsDir()) {
  const blocks: string[] = [];
  for (const ref of refs) {
    const { scope, name } = parseSkillRef(ref);
    const read = await readSkill(root, scope, name, appDir).catch(() => undefined);
    if (read?.text) blocks.push(read.text);
  }
  return blocks.join("\n\n");
}
