import { execFile } from "node:child_process";
import { lstat, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Git for a research project. Every command is pinned to this project's git dir,
 * so a sample project nested inside the lilac repo never commits to the app.
 * A project that is already its own repo uses that `.git`. A folder inside another
 * repo keeps history in `.lilac/git`, and a `.git` gitfile points at it so a tool
 * started in the folder (an agent's search) stops here. Without that file, search
 * walks up to the parent repo and applies the parent's gitignore, hiding folders
 * the project tree shows. The parent does not track the gitfile.
 */

export type Repo = { root: string; gitDir: string };

/**
 * Raw chat and per-machine state, as paths inside `.lilac/`. Each machine keeps its own, so git never carries
 * them: a shared repo would otherwise leak the chat and conflict on every pull.
 */
export const MACHINE_ENTRIES = [
  "channel.jsonl",
  "sync.json",
  "permissions.json",
  "spend.json",
  "dreams/",
  "memory/",
  // Live widgets belong to the chat messages that show them, so they stay on this machine too.
  "widgets/",
];

/** The files among `MACHINE_ENTRIES` the program rewrites often, from the project root. A branch switch must not swap them for an older tracked copy. */
export const MACHINE_FILES = [
  ".lilac/channel.jsonl",
  ".lilac/sync.json",
  ".lilac/permissions.json",
  ".lilac/spend.json",
  ".lilac/dreams/state.json",
];

/** Large outputs, traces, extra worktrees, and the graph working clone. Records under `research/` stay tracked. */
export const LILAC_GITIGNORE = `# Working memory. Records under research/ stay in git.
traces/
outputs/
worktrees/
git/
map.md
runs/
shell/
agent-tree.json
attachments/
graphs/
roster.json
# Raw chat and per-machine state. Each machine keeps its own.
${MACHINE_ENTRIES.join("\n")}
`;

type GitCommit = { hash: string; subject: string; date: string; body: string };

export async function openRepo(dir: string): Promise<Repo> {
  const root = await realpath(dir);
  const top = await discoverTop(root);
  if (top === root) return { root, gitDir: await resolveGitDir(path.join(root, ".git")) };
  // Nested in another repo (examples/welcome inside lilac): keep history beside the parent.
  if (top) {
    const repo = await openIsolated(root);
    await ensureGitfile(repo);
    return repo;
  }
  await execGit(["init", "-q", "-b", "main", root], { cwd: root });
  return { root, gitDir: path.join(root, ".git") };
}

/** `.git` may be the directory, or a gitfile (`gitdir: .lilac/git`) that points at it. */
async function resolveGitDir(gitPath: string): Promise<string> {
  let text = "";
  try {
    if ((await lstat(gitPath)).isDirectory()) return gitPath;
    text = await readFile(gitPath, "utf8");
  } catch {
    return gitPath;
  }
  const line = text.split("\n").find((row) => row.startsWith("gitdir:"));
  if (!line) return gitPath;
  return path.resolve(path.dirname(gitPath), line.slice("gitdir:".length).trim());
}

/** Point `.git` at the isolated dir so git and ripgrep in this folder do not use the parent repo. */
async function ensureGitfile(repo: Repo) {
  const gitfile = path.join(repo.root, ".git");
  if (await exists(gitfile)) return;
  const relative = path.relative(repo.root, repo.gitDir);
  await writeFile(gitfile, `gitdir: ${relative}\n`);
}

export async function ensureGitignore(repo: Repo) {
  const file = path.join(repo.root, ".lilac", ".gitignore");
  await mkdir(path.dirname(file), { recursive: true });
  const current = await readFile(file, "utf8").catch(() => "");
  if (!current) {
    await writeFile(file, LILAC_GITIGNORE);
    return;
  }
  // The map and the run logs are working memory, even in a project that already had an ignore file.
  const missing = [
    "map.md",
    "runs/",
    "shell/",
    "agent-tree.json",
    "attachments/",
    "graphs/",
    "roster.json",
    ...MACHINE_ENTRIES,
  ].filter((entry) => !current.split("\n").includes(entry));
  if (missing.length > 0) {
    await writeFile(file, `${current.endsWith("\n") ? current : `${current}\n`}${missing.join("\n")}\n`);
  }
}

/**
 * A project that committed the chat or per-machine files before they were ignored: drop them from the index
 * and commit that once. The files stay on disk. Returns whether anything was untracked.
 */
export async function untrackMachineFiles(repo: Repo, message: string): Promise<boolean> {
  const paths = MACHINE_ENTRIES.map((entry) => `.lilac/${entry}`);
  if (!(await runGit(repo, ["ls-files", "--", ...paths]))) return false;
  await runGit(repo, ["rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", ...paths]);
  await commitIndex(repo, message, false);
  return true;
}

/** First commit on a new repo. Research records stay unstaged so each question branch adds its own. */
export async function ensureRootCommit(repo: Repo, message: string): Promise<boolean> {
  if (await hasHead(repo)) return false;
  await runGit(repo, ["add", "-A"]);
  await runGit(repo, ["rm", "-r", "-q", "--cached", "--ignore-unmatch", ".lilac/research"]);
  await commitIndex(repo, message, true);
  return true;
}

export async function runGit(repo: Repo, args: string[], input?: string): Promise<string> {
  return execGit(
    [
      "--no-pager",
      "-c",
      "safe.directory=*",
      "-c",
      "commit.gpgsign=false",
      `--git-dir=${repo.gitDir}`,
      `--work-tree=${repo.root}`,
      ...args,
    ],
    { cwd: repo.root, input },
  );
}

/**
 * Git inside a linked worktree. Its `.git` file points at that checkout's index.
 * `runGit` is pinned to the project root, so it cannot see this index.
 */
export async function runGitIn(cwd: string, args: string[]): Promise<string> {
  return execGit(["--no-pager", "-c", "safe.directory=*", "-c", "commit.gpgsign=false", "-C", cwd, ...args], {
    cwd,
  });
}

/**
 * Files in the work tree that git would show: tracked plus untracked, minus what `.gitignore` hides and
 * what was deleted. One git call, instead of reading every directory (a lab repo has thousands).
 */
export async function visibleFiles(repo: Repo): Promise<string[]> {
  const [listed, deleted] = await Promise.all([
    runGit(repo, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]),
    runGit(repo, ["ls-files", "-z", "--deleted"]),
  ]);
  const gone = new Set(deleted.split("\0"));
  return [...new Set(listed.split("\0"))].filter((file) => file && !gone.has(file));
}

/**
 * Ignored files and ignored folders, each folder as one entry (git does not open it), as project-relative
 * paths. A folder ends in "/". This is the part `visibleFiles` leaves out.
 */
export async function ignoredPaths(repo: Repo): Promise<string[]> {
  const listed = await runGit(repo, [
    "ls-files",
    "-z",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--directory",
  ]);
  return listed.split("\0").filter(Boolean);
}

export async function branches(repo: Repo): Promise<string[]> {
  const raw = await runGit(repo, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]);
  return raw ? raw.split("\n").filter(Boolean) : [];
}

export async function currentBranch(repo: Repo): Promise<string> {
  return runGit(repo, ["branch", "--show-current"]);
}

export async function baseBranch(repo: Repo): Promise<string> {
  const names = await branches(repo);
  if (names.includes("main")) return "main";
  if (names.includes("master")) return "master";
  const current = await currentBranch(repo);
  if (current && !current.startsWith("q/") && !current.startsWith("exp/")) return current;
  const other = names.find((name) => !name.startsWith("q/") && !name.startsWith("exp/"));
  if (other) return other;
  throw new Error("The project has no branch to start a question from");
}

export async function checkout(repo: Repo, branch: string) {
  if ((await currentBranch(repo)) === branch) return;
  await runGit(repo, ["checkout", "--quiet", branch]);
}

export async function createBranch(repo: Repo, branch: string, from: string) {
  await runGit(repo, ["checkout", "--quiet", "-b", branch, from]);
}

/** Stage `paths`, or the whole work tree, and commit. Returns the new hash, or nothing if there was nothing to commit. */
export async function commitAll(
  repo: Repo,
  message: string,
  options?: { allowEmpty?: boolean; paths?: string[] },
): Promise<string | undefined> {
  if (options?.paths) await runGit(repo, ["add", "--", ...options.paths]);
  else await runGit(repo, ["add", "-A"]);
  const staged = await runGit(repo, ["diff", "--cached", "--name-only"]);
  if (!staged && !options?.allowEmpty) return undefined;
  await commitIndex(repo, message, !staged);
  return runGit(repo, ["rev-parse", "HEAD"]);
}

/** `git log` of `range` (a branch, or `main..q/id`), newest first. */
export async function readLog(repo: Repo, range: string): Promise<GitCommit[]> {
  const raw = await runGit(repo, ["log", "--format=%H%x1f%s%x1f%aI%x1f%b%x1e", range]);
  if (!raw.trim()) return [];
  const commits: GitCommit[] = [];
  for (const record of raw.split("\x1e")) {
    const text = record.replace(/^\n/, "");
    if (!text.trim()) continue;
    const parts = text.split("\x1f");
    const hash = parts[0];
    if (!hash) continue;
    commits.push({ hash, subject: parts[1] ?? "", date: parts[2] ?? "", body: parts.slice(3).join("\x1f") });
  }
  return commits;
}

export async function readBlob(repo: Repo, rev: string, file: string): Promise<string | undefined> {
  try {
    return await runGit(repo, ["show", `${rev}:${file}`]);
  } catch (error) {
    const message = String(error);
    if (
      message.includes("does not exist") ||
      message.includes("exists on disk") ||
      message.includes("invalid object")
    )
      return undefined;
    throw error;
  }
}

export async function tagExists(repo: Repo, name: string): Promise<boolean> {
  try {
    await runGit(repo, ["rev-parse", "--verify", "--quiet", `refs/tags/${name}`]);
    return true;
  } catch {
    return false;
  }
}

/** True when every commit on `branch` is already on `base`: the work was merged. */
export async function isMerged(repo: Repo, branch: string, base: string): Promise<boolean> {
  try {
    await runGit(repo, ["merge-base", "--is-ancestor", branch, base]);
    return true;
  } catch {
    return false;
  }
}

export async function annotatedTag(repo: Repo, name: string, message: string) {
  await runGit(repo, ["tag", "-a", name, "-F", "-"], message.endsWith("\n") ? message : `${message}\n`);
}

/** A second checkout, only for a conflicting experiment. `branch` is the new fork. */
export async function addWorktree(repo: Repo, dest: string, branch: string, start: string) {
  await mkdir(path.dirname(dest), { recursive: true });
  await runGit(repo, ["worktree", "add", "--quiet", "-b", branch, dest, start]);
}

async function commitIndex(repo: Repo, message: string, empty: boolean) {
  const args = ["commit", "--quiet", "-F", "-"];
  if (empty) args.push("--allow-empty");
  await runGit(repo, args, message.endsWith("\n") ? message : `${message}\n`);
}

async function hasHead(repo: Repo) {
  try {
    await runGit(repo, ["rev-parse", "--verify", "--quiet", "HEAD"]);
    return true;
  } catch {
    return false;
  }
}

async function openIsolated(root: string): Promise<Repo> {
  const gitDir = path.join(root, ".lilac", "git");
  if (!(await exists(path.join(gitDir, "HEAD")))) {
    await mkdir(path.dirname(gitDir), { recursive: true });
    await execGit(["init", "-q", "-b", "main"], {
      cwd: root,
      env: { ...gitEnv(), GIT_DIR: gitDir, GIT_WORK_TREE: root },
    });
  }
  return { root, gitDir };
}

async function discoverTop(dir: string): Promise<string | undefined> {
  try {
    return await execGit(
      ["--no-pager", "-c", "safe.directory=*", "-C", dir, "rev-parse", "--show-toplevel"],
      {
        cwd: dir,
      },
    );
  } catch {
    return undefined;
  }
}

function execGit(
  args: string[],
  options: { cwd: string; input?: string; env?: NodeJS.ProcessEnv },
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "git",
      args,
      { cwd: options.cwd, env: options.env ?? gitEnv(), maxBuffer: 10 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr.trim() || error.message));
          return;
        }
        resolve(stdout.replace(/\n$/, ""));
      },
    );
    // Only feed stdin when a command asked for it (`commit -F -`). Other git commands close stdin, and writing then throws EPIPE.
    if (options.input !== undefined) {
      child.stdin?.on("error", () => {});
      child.stdin?.end(options.input);
    }
  });
}

function gitEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  // Never inherit a caller-pinned repo. Author is lilac, so a commit never asks who you are.
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  env.GIT_AUTHOR_NAME = "lilac";
  env.GIT_AUTHOR_EMAIL = "lilac@local";
  env.GIT_COMMITTER_NAME = "lilac";
  env.GIT_COMMITTER_EMAIL = "lilac@local";
  env.GIT_TERMINAL_PROMPT = "0";
  env.GIT_EDITOR = "true";
  return env;
}

async function realpath(dir: string) {
  const { realpath: resolve } = await import("node:fs/promises");
  return resolve(dir);
}

async function exists(file: string) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}
