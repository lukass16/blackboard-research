import { execFile } from "node:child_process";
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { readLock, skillsDir, validateSkill, writeLock } from "./skills.js";

const exec = promisify(execFile);

const GITHUB = "https://github.com";

export type Source = { repo: string; path: string; commit: string };

/** `owner/repo/path/to/skill@<40-hex commit>`. A branch or a short sha moves, so neither is accepted. */
export function parseSource(spec: string): Source {
  const match = /^([\w.-]+\/[\w.-]+)\/(.+)@([0-9a-f]{40})$/.exec(spec);
  if (!match) throw new Error(`Expected <owner>/<repo>/<path>@<40-character commit>, got "${spec}"`);
  return { repo: match[1], path: match[2].replace(/\/+$/, ""), commit: match[3] };
}

/** What a reviewer sees before a skill is added: every file, and which ones can run. */
export type Review = {
  name: string;
  license: string;
  source: string;
  files: Array<{ path: string; bytes: number; runnable: boolean }>;
};

async function walk(dir: string, base = dir): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) =>
      entry.isDirectory()
        ? walk(path.join(dir, entry.name), base)
        : [path.relative(base, path.join(dir, entry.name))],
    ),
  );
  return nested.flat().sort();
}

/**
 * Copy one pinned skill folder from a repository into `.lilac/skills/` and record it in the lock.
 * A skill's scripts run with the agent's shell, so `confirm` sees every file first and can refuse.
 */
export async function addSkill(
  root: string,
  spec: string,
  confirm: (review: Review) => Promise<boolean>,
  // Where repositories live. A test points this at a local folder.
  host = GITHUB,
): Promise<Review | undefined> {
  const source = parseSource(spec);
  const work = await mkdtemp(path.join(tmpdir(), "lilac-skill-"));
  try {
    const git = (...args: string[]) => exec("git", args, { cwd: work, maxBuffer: 10 * 1024 * 1024 });
    // Only this folder and the repo's license come down, at exactly this commit.
    await git("init", "-q");
    await git("remote", "add", "origin", `${host}/${source.repo}.git`);
    await git("sparse-checkout", "set", "--no-cone", `/${source.path}/`, "/LICENSE*");
    await git("fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", source.commit);
    await git("checkout", "-q", "FETCH_HEAD");

    const folder = path.join(work, source.path);
    const { skill } = await validateSkill(folder);
    const repoLicense = await licenseHeadline(work);
    const files = await Promise.all(
      (await walk(folder)).map(async (file) => {
        const info = await lstat(path.join(folder, file));
        return {
          path: file,
          bytes: info.size,
          runnable: file.startsWith("scripts/") || (info.mode & 0o111) !== 0,
        };
      }),
    );
    const review: Review = {
      name: skill.name,
      license: skill.license ?? repoLicense ?? "unknown",
      source: `${source.repo}/${source.path}@${source.commit}`,
      files,
    };
    if (!(await confirm(review))) return undefined;

    const target = path.join(skillsDir(root), skill.name);
    await mkdir(skillsDir(root), { recursive: true });
    await rm(target, { recursive: true, force: true });
    await cp(folder, target, { recursive: true });
    const lock = await readLock(root);
    lock[skill.name] = {
      source: `${source.repo}/${source.path}`,
      commit: source.commit,
      license: review.license,
    };
    await writeLock(root, lock);
    return review;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** First line of the repo's license file ("MIT License"), for a skill that names no license of its own. */
async function licenseHeadline(dir: string) {
  const name = (await readdir(dir)).find((file) => /^LICENSE/i.test(file));
  if (!name) return undefined;
  return (await readFile(path.join(dir, name), "utf8"))
    .split("\n")
    .find((line) => line.trim())
    ?.trim();
}
