import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { isCloneUrl } from "../remote/wire.js";
import { projectSlug, scaffoldProject, setupProject, uniqueProjectPath } from "../scaffold.js";

const run = promisify(execFile);

/**
 * The projects a worker holds: folders added with `lilac worker --project`, plus every Lilac project under
 * its projects root (`~/lilac-projects` unless `--projects-root`). The worker opens only these paths, since
 * it is the last check between the control plane and this machine's disk (wire contract §5).
 * The added folders are kept in `worker.json` in the app config dir.
 */
export type WorkerProjects = {
  root: string;
  /** Every held project, as absolute paths. */
  list(): Promise<string[]>;
  /** May the worker open `dir`? Held projects and anything under the root. */
  allows(dir: string): Promise<boolean>;
  add(dir: string): Promise<void>;
  /** A new project from the starter files. Without `dir`, a fresh folder under the root. */
  create(name: string, dir?: string): Promise<string>;
  /** Clone a git repository and make it a Lilac project. Uses this machine's own git credentials. */
  clone(gitUrl: string, name?: string, dir?: string): Promise<string>;
};

/** True when `child` is `parent` or inside it, after resolving `..`. */
function within(parent: string, child: string) {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function openWorkerProjects(configDir: string, root: string): WorkerProjects {
  const file = path.join(configDir, "worker.json");
  const readAdded = async (): Promise<string[]> =>
    JSON.parse(await readFile(file, "utf8").catch(() => "{}")).projects ?? [];

  /** A target folder for create or clone: given (absolute, new or empty), or a fresh one under the root. */
  async function target(name: string, dir?: string) {
    if (!dir) {
      await mkdir(root, { recursive: true });
      return uniqueProjectPath(root, projectSlug(name));
    }
    if (!path.isAbsolute(dir)) throw new Error(`Not an absolute path: ${dir}`);
    if (existsSync(dir) && (await readdir(dir)).length > 0) throw new Error(`${dir} is not empty`);
    return path.resolve(dir);
  }

  const projects: WorkerProjects = {
    root,
    async list() {
      const underRoot = await readdir(root, { withFileTypes: true }).catch(() => []);
      const found = underRoot
        .filter((entry) => entry.isDirectory() && existsSync(path.join(root, entry.name, "lilac.toml")))
        .map((entry) => path.join(root, entry.name));
      return [...new Set([...(await readAdded()), ...found])].filter((dir) => existsSync(dir));
    },
    async allows(dir) {
      const resolved = path.resolve(dir);
      return within(root, resolved) || (await readAdded()).includes(resolved);
    },
    async add(dir) {
      const added = await readAdded();
      const resolved = path.resolve(dir);
      if (added.includes(resolved)) return;
      await mkdir(configDir, { recursive: true });
      await writeFile(file, `${JSON.stringify({ projects: [...added, resolved] }, null, 2)}\n`);
    },
    async create(name, dir) {
      const folder = await target(name, dir);
      await scaffoldProject(folder);
      await projects.add(folder);
      return folder;
    },
    async clone(gitUrl, name, dir) {
      if (!isCloneUrl(gitUrl)) throw new Error(`Not an https or ssh git URL: ${gitUrl}`);
      const folder = await target(name ?? path.basename(gitUrl).replace(/\.git$/, ""), dir);
      // No prompt can be answered on a headless worker: fail instead of waiting for a password.
      await run("git", ["-c", "protocol.ext.allow=never", "clone", "--", gitUrl, folder], {
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        timeout: 280_000,
      });
      await setupProject(folder);
      await projects.add(folder);
      return folder;
    },
  };
  return projects;
}
