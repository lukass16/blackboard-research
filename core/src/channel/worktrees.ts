import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import {
  addWorktree,
  baseBranch,
  branches,
  currentBranch,
  isMerged,
  type Repo,
  runGit,
  runGitIn,
} from "../research/git.js";

/**
 * Move `agent/<old>` onto `agent/<new>` so a rename keeps the checkout and its commits.
 * Same slug (a case change) is a no-op. A name that has never run has nothing to move.
 */
export async function renameAgentCheckout(repo: Repo, from: string, to: string) {
  const oldSlug = agentSlug(from);
  const newSlug = agentSlug(to);
  if (oldSlug === newSlug) return;
  const oldDest = path.join(repo.root, ".lilac", "worktrees", "agents", oldSlug);
  const newDest = path.join(repo.root, ".lilac", "worktrees", "agents", newSlug);
  const oldBranch = `agent/${oldSlug}`;
  const newBranch = `agent/${newSlug}`;
  if ((await branches(repo)).includes(newBranch))
    throw new Error(`${newBranch} already exists. Pick a name that does not share that branch.`);
  const hasDir = await stat(oldDest).then(
    () => true,
    () => false,
  );
  if (hasDir) {
    await mkdir(path.dirname(newDest), { recursive: true });
    await runGit(repo, ["worktree", "move", oldDest, newDest]);
  }
  if ((await branches(repo)).includes(oldBranch)) await runGit(repo, ["branch", "-m", oldBranch, newBranch]);
}

/** Branch and directory slug for one roster name. Two names can share one slug. */
export function agentSlug(name: string) {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug) throw new Error(`"${name}" cannot name a worktree`);
  return slug;
}

/**
 * The worker's own checkout, so the coordinator can merge `agent/<name>` later.
 * A second call returns the checkout that is already there.
 */
export async function ensureAgentWorktree(repo: Repo, name: string): Promise<string> {
  const slug = agentSlug(name);
  const dest = path.join(repo.root, ".lilac", "worktrees", "agents", slug);
  if (
    await stat(dest).then(
      () => true,
      () => false,
    )
  )
    return dest;

  const branch = `agent/${slug}`;
  await mkdir(path.dirname(dest), { recursive: true });
  if ((await branches(repo)).includes(branch)) {
    await runGit(repo, ["worktree", "add", "--quiet", dest, branch]);
    return dest;
  }
  await addWorktree(repo, dest, branch, await baseBranch(repo));
  return dest;
}

/** `origin`'s URL as written, or undefined when the project has no git remote. */
const originUrl = (repo: Repo) =>
  runGit(repo, ["config", "--get", "remote.origin.url"]).then(
    (url) => url.trim() || undefined,
    () => undefined,
  );

/**
 * An agent placed on another machine: push its branch so the home machine can fetch and merge it.
 * Branches travel through the git remote; the chat only carries the words. Throws a notice-ready message.
 */
export async function pushAgentBranch(repo: Repo, name: string) {
  const branch = `agent/${agentSlug(name)}`;
  if (!(await originUrl(repo)))
    throw new Error(
      `${name} ran on another machine, and this project has no git remote, so ${branch} cannot reach the lead. Add one with \`git remote add origin <url>\`.`,
    );
  await runGit(repo, ["push", "--quiet", "origin", branch]).catch((error: Error) => {
    throw new Error(`${name}'s branch ${branch} could not be pushed: ${error.message}`);
  });
}

/**
 * Home machine, before the lead's turn: fetch the branches of agents that ran elsewhere into `agent/<name>`,
 * so `lilac merge` and the lead see them as local. Fast-forward only. An agent that has pushed nothing yet is skipped.
 */
export async function fetchAgentBranches(repo: Repo, names: readonly string[]) {
  if (names.length === 0) return;
  if (!(await originUrl(repo)))
    throw new Error(
      `${names.join(", ")} run on other machines, and this project has no git remote, so their branches cannot reach you. Add one with \`git remote add origin <url>\`.`,
    );
  for (const name of names) {
    const branch = `agent/${agentSlug(name)}`;
    await runGit(repo, ["fetch", "--quiet", "origin", `${branch}:${branch}`]).catch((error: Error) => {
      if (/couldn't find remote ref/.test(error.message)) return;
      throw new Error(`${name}'s branch ${branch} could not be fetched: ${error.message}`);
    });
  }
}

/** One worker checkout. `path` is absent when the branch remains but the directory is gone. */
type AgentCheckout = {
  slug: string;
  branch: string;
  path?: string;
  /** Modified or untracked files. A missing directory is not dirty. */
  dirty: boolean;
  /** Ignored files that exist only in this directory. */
  ignored: boolean;
  /** Every commit on the branch is already on HEAD. A missing branch counts as merged. */
  merged: boolean;
};

/**
 * Merge `agent/<name>` into the project checkout, then remove the worktree and the branch.
 * A second call does nothing once both are gone. A conflict is aborted and left for a hand merge.
 */
export async function mergeWorkerBranch(repo: Repo, name: string): Promise<string> {
  const checkout = await oneCheckout(repo, name);
  if (!checkout) return `agent/${agentSlug(name)} is already gone.`;
  await assertProjectBranch(repo, checkout.branch);
  if (await projectDirty(repo)) {
    throw new Error(
      `The project checkout has uncommitted changes. Commit or stash them before merging ${checkout.branch}.`,
    );
  }
  // Uncommitted files are not on the branch, so a merge would drop them on the floor.
  if (checkout.dirty) {
    throw new Error(
      `${checkout.branch} has uncommitted changes in its worktree. Commit them there, or discard the worker with --force.`,
    );
  }
  if (!checkout.merged) await mergeIntoHead(repo, checkout.branch);
  // Re-read so the branch counts as merged. The snapshot from before the merge does not.
  const merged = await oneCheckout(repo, name);
  if (merged) await removeAgentCheckout(repo, merged, false);
  return `Merged ${checkout.branch} and removed its worktree.`;
}

/**
 * Remove a worker worktree and its branch.
 * Refuses uncommitted files and commits that are not on HEAD unless `force` is set.
 */
export async function discardWorkerBranch(repo: Repo, name: string, force = false): Promise<string> {
  const checkout = await oneCheckout(repo, name);
  if (!checkout) return `agent/${agentSlug(name)} is already gone.`;
  if ((await currentBranch(repo)) === checkout.branch) {
    throw new Error(`Cannot discard ${checkout.branch} while it is checked out in the project root.`);
  }
  if (!force && checkout.dirty) {
    throw new Error(`${checkout.branch} has uncommitted changes. Pass --force to discard them.`);
  }
  if (!force && checkout.ignored) {
    throw new Error(
      `${checkout.branch} has ignored files only in its worktree. Pass --force to discard them.`,
    );
  }
  if (!force && !checkout.merged) {
    throw new Error(`${checkout.branch} is not merged. Pass --force to discard it.`);
  }
  await removeAgentCheckout(repo, checkout, force);
  return force ? `Discarded ${checkout.branch}.` : `Removed merged ${checkout.branch}.`;
}

/**
 * Drop agent checkouts whose commits are already on HEAD, and git's stale worktree records.
 * Dirty checkouts, ignored files, and commits not on HEAD stay. Other worktrees stay too.
 */
export async function pruneAgentWorktrees(repo: Repo): Promise<string[]> {
  await runGit(repo, ["worktree", "prune"]);
  const removed: string[] = [];
  for (const checkout of await loadAgentCheckouts(repo)) {
    // Ignored files exist only in the directory, so an automatic prune must not delete them.
    if (checkout.dirty || checkout.ignored || !checkout.merged) continue;
    try {
      await removeAgentCheckout(repo, checkout, false);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Still checked out, locked, or unclean. Leave it for a later prune.
      if (/modified or untracked|locked|used by worktree|cannot remove|checked out/.test(message)) continue;
      throw error;
    }
    removed.push(checkout.slug);
  }
  return removed;
}

async function oneCheckout(repo: Repo, name: string): Promise<AgentCheckout | undefined> {
  const slug = agentSlug(name);
  return (await loadAgentCheckouts(repo)).find((checkout) => checkout.slug === slug);
}

async function loadAgentCheckouts(repo: Repo): Promise<AgentCheckout[]> {
  const listed = await listWorktrees(repo);
  const names = await branches(repo);
  const slugs = new Set<string>();
  for (const branch of names) {
    const slug = slugOfAgentBranch(branch);
    if (slug) slugs.add(slug);
  }
  for (const item of listed) {
    const slug = item.branch ? slugOfAgentBranch(item.branch) : undefined;
    if (slug) slugs.add(slug);
  }
  const checkouts: AgentCheckout[] = [];
  for (const slug of slugs) {
    const branch = `agent/${slug}`;
    const item = listed.find((entry) => entry.branch === branch);
    const hasBranch = names.includes(branch);
    const status = item ? await worktreeStatus(item.path) : { dirty: false, ignored: false };
    checkouts.push({
      slug,
      branch,
      path: item?.path,
      dirty: status.dirty,
      ignored: status.ignored,
      merged: hasBranch ? await isMerged(repo, branch, "HEAD") : true,
    });
  }
  return checkouts;
}

function slugOfAgentBranch(branch: string) {
  if (!branch.startsWith("agent/")) return;
  const slug = branch.slice("agent/".length);
  if (!slug || slug.includes("/") || slug.startsWith("-")) return;
  return slug;
}

type ListedWorktree = { path: string; branch?: string };

async function listWorktrees(repo: Repo): Promise<ListedWorktree[]> {
  const raw = await runGit(repo, ["worktree", "list", "--porcelain"]);
  const listed: ListedWorktree[] = [];
  let current: ListedWorktree | undefined;
  for (const line of raw.split("\n")) {
    if (line.startsWith("worktree ")) {
      current = { path: line.slice("worktree ".length) };
      listed.push(current);
    } else if (line.startsWith("branch ") && current) {
      const ref = line.slice("branch ".length);
      current.branch = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : ref;
    }
  }
  return listed;
}

/**
 * Fail closed. A checkout we cannot read might hold work, so treat it as dirty.
 * Ignored files are listed as directories, so a large ignored tree stays one line.
 */
async function worktreeStatus(dir: string): Promise<{ dirty: boolean; ignored: boolean }> {
  try {
    const status = await runGitIn(dir, ["status", "--porcelain"]);
    const ignored = await runGitIn(dir, ["ls-files", "-o", "-i", "--exclude-standard", "--directory"]);
    return { dirty: status.trim().length > 0, ignored: ignored.trim().length > 0 };
  } catch {
    return { dirty: true, ignored: false };
  }
}

async function projectDirty(repo: Repo) {
  const status = await runGit(repo, ["status", "--porcelain"]);
  return status.trim().length > 0;
}

async function assertProjectBranch(repo: Repo, branch: string) {
  const head = await currentBranch(repo);
  if (!head) throw new Error("The project checkout is detached. Check out a branch, then merge.");
  if (head === branch) {
    throw new Error(`Already on ${branch}. Check out the branch that should keep the work, then merge.`);
  }
}

async function mergeIntoHead(repo: Repo, branch: string) {
  try {
    await runGit(repo, ["merge", "--no-edit", branch]);
  } catch (error) {
    // Leave the project checkout usable. The user merges by hand if git cannot.
    await runGit(repo, ["merge", "--abort"]).catch(() => {});
    const detail = (error instanceof Error ? error.message : String(error)).split("\n")[0];
    throw new Error(`Merge of ${branch} stopped. ${detail} Merge it by hand from the project root.`);
  }
}

/** The worktree goes first. Git will not delete a branch that is still checked out. */
async function removeAgentCheckout(repo: Repo, checkout: AgentCheckout, force: boolean) {
  // Ignored files are local-only. Callers that must keep them never reach this.
  if (!force && (checkout.dirty || !checkout.merged)) {
    throw new Error(`${checkout.branch} still has work that is not on HEAD.`);
  }
  if ((await currentBranch(repo)) === checkout.branch) {
    throw new Error(`Cannot remove ${checkout.branch} while it is checked out in the project root.`);
  }
  if (checkout.path && checkout.path !== repo.root) {
    const args = ["worktree", "remove"];
    if (force) args.push("--force");
    args.push(checkout.path);
    await runGit(repo, args);
  }
  if ((await branches(repo)).includes(checkout.branch)) {
    await runGit(repo, ["branch", force ? "-D" : "-d", checkout.branch]);
  }
}
