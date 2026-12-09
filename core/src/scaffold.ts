import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Roster } from "./remote/wire.js";
import type { ProjectRoster } from "./roster/state.js";
import { ensureRules } from "./rules/rules.js";

/**
 * A new Lilac project's starting files. The desktop app creates projects with it, and so does a worker
 * when the app asks for a new project on another machine. Only Node built-ins and the rules seeding, so
 * the desktop shell can import it from its thin copy of the core.
 */

/** Folder slug from a display name: lowercase words, no path separators or traversal. */
export function projectSlug(name: string): string {
  const title = name.trim();
  if (!title || /[/\\]/.test(title) || /\.\./.test(title))
    throw new Error(`"${name}" is not a valid project name`);
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  if (!slug || slug === "." || slug === "..") throw new Error(`"${name}" is not a valid project name`);
  return slug;
}

/** `<projectsDir>/<slug>`, then `-2`, `-3`, … when that folder already exists. */
export async function uniqueProjectPath(projectsRoot: string, slug: string): Promise<string> {
  let candidate = path.join(projectsRoot, slug);
  let suffix = 2;
  while (existsSync(candidate)) {
    candidate = path.join(projectsRoot, `${slug}-${suffix}`);
    suffix += 1;
  }
  return candidate;
}

/** First lilac.toml of a new project: OpenCode through OpenRouter is the default agent. */
const STARTER_CONFIG = `# lilac project settings.
#
# ACP agents besides the built-in \`echo\`. The first agent here is the default;
# \`@name\` in the chat picks another. The key is the OPENROUTER_API_KEY environment
# variable of the core, or set it in Settings. Do not put a key in this file.

[agents.opencode]
provider = "openrouter"
model = "qwen/qwen3-coder"
`;

/**
 * Create a project under `projectsRoot` with the lilac scaffold. Git history starts when it is first opened.
 * With a `roster`, the project starts with that team: only a marker is written here, and the core applies
 * it when the project opens (`finishPendingApply`), because the launcher's copy of the core is thin.
 */
export async function createProject(projectsRoot: string, name: string, roster?: Roster): Promise<string> {
  const dir = await uniqueProjectPath(projectsRoot, projectSlug(name));
  await scaffoldProject(dir);
  if (roster) {
    // `sha` is filled in from the applied team on open, so a team just picked is not "edited".
    const state: ProjectRoster = {
      from: { name: roster.name, version: roster.version, sha: "" },
      apply: roster.snapshot,
      history: [],
    };
    await mkdir(path.join(dir, ".lilac"), { recursive: true });
    await writeFile(path.join(dir, ".lilac", "roster.json"), `${JSON.stringify(state, null, 2)}\n`);
  }
  return dir;
}

/**
 * Write the starter files into `dir` (made if missing): the config and the shared rules. No notes: the
 * project summary is project state in `.lilac/`, shown atop the Project window, so the tree starts clean.
 */
export async function scaffoldProject(dir: string) {
  await mkdir(dir, { recursive: true });
  // The summary is not a file in this tree. It is written later, into .lilac/summary.md.
  await writeFile(path.join(dir, "lilac.toml"), STARTER_CONFIG);
  await ensureRules(dir);
}

/**
 * Turn an existing folder into a lilac project: add the starter `lilac.toml`. Nothing else is touched, and
 * an existing config is left as is. The core starts the folder's git history when it opens it (and keeps
 * it beside the parent repo if the folder sits inside one), so no `git init` is needed here.
 */
export async function setupProject(dir: string) {
  const config = path.join(dir, "lilac.toml");
  if (!existsSync(config)) await writeFile(config, STARTER_CONFIG);
  await ensureRules(dir);
}
