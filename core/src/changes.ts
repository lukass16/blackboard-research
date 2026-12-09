import { readFile } from "node:fs/promises";
import path from "node:path";
import { type Repo, runGit } from "./research/git.js";

/** Untracked files bigger than this are listed without their text, like binaries. */
const MAX_UNTRACKED_BYTES = 200 * 1024;

/** Dot-folders (`.lilac`, `.git`) stay out of the Changes view, like the file tree. */
const HIDDEN = ":(exclude).lilac";

/**
 * Read-only git views for the Changes tab: the working tree against HEAD, or a past commit.
 * Output is plain unified diff text; the UI parses it.
 */
export function openChanges(repo: Repo, root: string) {
  return {
    /** Recent commits, newest first. */
    async log() {
      const raw = await runGit(repo, ["log", "-n", "30", "--format=%H%x1f%s%x1f%aI"]).catch(() => "");
      return raw
        .split("\n")
        .filter(Boolean)
        .map((line) => {
          const [hash = "", subject = "", date = ""] = line.split("\x1f");
          return { hash, subject, date };
        });
    },

    /** One commit's diff, or the working tree's when `commit` is unset. `file` narrows to one path. */
    async diff(commit?: string, file?: string) {
      // The hash goes to git as an argument, so it must look like one (never `--option`).
      if (commit && !/^[0-9a-f]{7,40}$/.test(commit)) throw new Error(`Not a commit: ${commit}`);
      const scope = file ? [file] : ["."];
      const flags = ["--no-color", "--no-ext-diff"];
      if (commit) {
        return runGit(repo, ["show", ...flags, "-m", "--first-parent", "--format=", commit, "--", ...scope]);
      }
      // No HEAD yet means nothing to compare against.
      const tracked = await runGit(repo, ["diff", ...flags, "HEAD", "--", ...scope, HIDDEN]).catch(() => "");
      const untracked = await runGit(repo, [
        "ls-files",
        "--others",
        "--exclude-standard",
        "--",
        ...scope,
        HIDDEN,
      ]);
      const added = await Promise.all(untracked.split("\n").filter(Boolean).map(addedFileDiff));
      return [tracked, ...added].filter(Boolean).join("\n");
    },
  };

  /** `git diff` skips untracked files, so write their diff by hand: every line is an addition. */
  async function addedFileDiff(file: string) {
    const head = `diff --git a/${file} b/${file}\nnew file mode 100644`;
    const bytes = await readFile(path.join(root, file)).catch(() => undefined);
    if (!bytes || bytes.length > MAX_UNTRACKED_BYTES || bytes.includes(0)) {
      return `${head}\nBinary files /dev/null and b/${file} differ`;
    }
    const lines = bytes.toString("utf8").replace(/\n$/, "").split("\n");
    const body = lines.map((line) => `+${line}`).join("\n");
    return `${head}\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1,${lines.length} @@\n${body}`;
  }
}
