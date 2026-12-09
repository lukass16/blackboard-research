import { execFileSync } from "node:child_process";
import { type Dirent, type FSWatcher, lstatSync, readdirSync, realpathSync, statSync, watch } from "node:fs";
import { lstat, open, readdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "smol-toml";
import type { McpToolConfig } from "./agents/mcp.js";
import type { AgentConfig } from "./agents/registry.js";
import type { ContextConfig } from "./context/registry.js";
import { keepFrontmatter } from "./frontmatter.js";
import type { BudgetConfig } from "./models/spend.js";
import type { FileList, IgnoredEntry } from "./protocol.js";
import type { NetworkConfig } from "./sandbox/network.js";

/**
 * `lilac.toml`: launchable ACP agents (`[agents.name]`), the channel roster (`[[agent]]`),
 * what context they are given, and MCP servers (`[tools.<name>]`) handed to agent sessions.
 */
export type ProjectConfig = {
  agents?: Record<string, AgentConfig>;
  // Channel members. Absent means the default roster (Lead, Theory, Numerics, Reviewer).
  agent?: Array<{
    name?: string;
    role?: string;
    harness?: string;
    provider?: string;
    model?: string;
    effort?: string;
    color?: string;
    coordinator?: boolean;
  }>;
  budget?: BudgetConfig;
  context?: ContextConfig;
  network?: NetworkConfig;
  // Who may @ whom. Absent means the star: workers reach only the coordinator.
  channel?: {
    topology?: string;
    links?: Array<{ from?: string; to?: string; directed?: boolean }>;
  };
  // `mode`: `ask`, `plan`, or `agent`. Absent means agent in dev and ask otherwise.
  // `accept-edits` and `auto` are old names for `agent`.
  // `level`: `default` (risky work still asks) or `full` (never ask). Absent means default.
  permissions?: { mode?: string; level?: string };
  // Where agents may read besides this folder. `project` (absent), `folders` plus `dirs`, or `machine`.
  access?: { scope?: string; dirs?: string[] };
  // Stdio (`command`) or remote (`url`). `env` and `headers` hold `${NAME}` refs, never tokens.
  tools?: Record<string, McpToolConfig>;
};

/** A project is a folder of MyST Markdown notes plus a `lilac.toml`. */
export async function openProject(dir: string) {
  const root = await realpath(path.resolve(dir));
  const configText = await readFile(path.join(root, "lilac.toml"), "utf8").catch(() => "");
  const config = parse(configText) as ProjectConfig;

  // Content we just wrote, so the watcher does not echo a save back to the editor.
  const written = new Map<string, string>();
  const pending = new Map<string, ReturnType<typeof setTimeout>>();
  let onChange: (note: string, markdown: string) => void = () => {};
  let onFiles: (relative: string) => void = () => {};
  const pathListeners: ((relative: string) => void)[] = [];
  const watcher: FSWatcher = watch(root, { recursive: true }, (_event, filename) => {
    // Hidden folders included: fresh artefact views live in `.lilac/views`.
    if (filename) for (const listener of pathListeners) listener(path.normalize(filename));
    const relative = filename ? relativeVisible(root, filename) : undefined;
    // Any visible file can change the map. Hidden folders (`.git`, `.lilac`) stay out.
    if (relative) onFiles(relative);
    const note = relative?.endsWith(".md") ? relative : undefined;
    if (!note) return;
    const timer = pending.get(note);
    if (timer) clearTimeout(timer);
    // One burst of filesystem events per save; read the file once it has settled.
    pending.set(
      note,
      setTimeout(() => {
        pending.delete(note);
        void readFile(path.join(root, note), "utf8")
          .then((markdown) => {
            if (written.get(note) === markdown) return;
            written.set(note, markdown);
            onChange(note, markdown);
          })
          .catch(() => {});
      }, 40),
    );
  });
  // A symlink cycle makes this recursive watcher emit ELOOP, and a denied folder emits EACCES.
  // With no listener that error kills the process. The watch is best-effort, so it is ignored.
  watcher.on("error", () => {});

  // Files for the explorer. A name starting with "." (`.git`, `.lilac`) hides that entry and anything under it,
  // and so does build junk such as `__pycache__`.
  const visible = (relative: string) =>
    relative.split("/").every((part) => !part.startsWith(".") && !isBuildJunk(part));
  // Where the file list comes from. The core sets git's view once git is open, so `.gitignore`d trees
  // (data, outputs, environments) are never read. Until then, and if git fails, the folder is walked.
  let gitFiles: (() => Promise<string[]>) | undefined;
  let gitIgnored: (() => Promise<string[]>) | undefined;

  // The folder walk is the fallback when git cannot list. Follow a symlink directory only when its
  // target stays inside the project and is not already on this walk, so a cycle cannot run forever.
  async function walkFiles(): Promise<FileList> {
    const files: string[] = [];
    const symlinks: string[] = [];
    const walk = async (dir: string, stack: string[]) => {
      let here: string;
      try {
        here = await realpath(dir);
      } catch {
        return;
      }
      if (!isInside(root, here) || stack.includes(here)) return;
      stack.push(here);
      let entries: Dirent[];
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        stack.pop();
        return;
      }
      for (const entry of entries) {
        if (entry.name.startsWith(".") || isBuildJunk(entry.name)) continue;
        const full = path.join(dir, entry.name);
        const kind = await kindOf(full, entry);
        const rel = path.relative(root, full);
        if (kind.symlink) symlinks.push(rel);
        if (!kind.dir) {
          files.push(rel);
          continue;
        }
        const target = await realpath(full).catch(() => undefined);
        if (target && isInside(root, target) && !stack.includes(target)) await walk(full, stack);
      }
      stack.pop();
    };
    await walk(root, []);
    return { files, symlinks };
  }

  async function listFileTree(): Promise<FileList> {
    const listed = await gitFiles?.().then(
      (files) => files.filter(visible),
      () => undefined,
    );
    // Git reports a symlink to a directory as a file. stat of the target is what makes it a folder.
    const collected = listed ? await classifyPaths(root, listed) : await walkFiles();
    // Dropped files live in `.lilac/attachments` so agents can read them. The rest of `.lilac` stays hidden.
    const attachments = path.join(root, ".lilac", "attachments");
    const dropped = await readdir(attachments, { recursive: true, withFileTypes: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return [];
      },
    );
    for (const entry of dropped) {
      const file = path.join(entry.parentPath, entry.name);
      if (entry.isFile() && visible(path.relative(attachments, file)))
        collected.files.push(path.relative(root, file));
    }
    collected.files.sort();
    collected.symlinks = [...new Set(collected.symlinks)].sort();
    return collected;
  }

  async function listFiles() {
    const { files } = await listFileTree();
    // A trailing slash is a directory marker (a nested repo), not a file the map or notes can read.
    return files.filter((file) => !file.endsWith("/"));
  }

  return {
    root,
    config,

    // Notes are the project's .md files, the same hidden-folder rule as the file list.
    async listNotes() {
      const files = await listFiles();
      return files.filter((file) => file.endsWith(".md"));
    },

    listFiles,

    /** Files for the explorer, plus the symlink paths among them. A directory symlink is not in `files`. */
    listFileTree,

    /**
     * Replace the folder walk with git's view: `files` is what to show, `ignored` is what git hides (files,
     * and folders ending in "/"). A failing `files` falls back to the walk.
     */
    useFileSource(files: () => Promise<string[]>, ignored: () => Promise<string[]>) {
      gitFiles = files;
      gitIgnored = ignored;
    },

    /**
     * What `listFiles` leaves out because git ignores it. No `dir`: every ignored file and folder, folders
     * unopened. A `dir`: its direct children, so an ignored tree is read one level at a time.
     * Hidden names and build junk (`.git`, `node_modules`, `venv`) stay out either way.
     */
    async listIgnored(dir?: string): Promise<IgnoredEntry[]> {
      if (!dir) {
        const listed = (await gitIgnored?.().catch(() => undefined)) ?? [];
        const entries: IgnoredEntry[] = [];
        const unresolved: IgnoredEntry[] = [];
        for (const item of listed) {
          const pathName = item.replace(/\/$/, "");
          if (!visible(pathName)) continue;
          // Git's trailing slash is lstat: a symlink to a directory has no slash, so it still needs stat.
          if (item.endsWith("/")) entries.push({ path: pathName, dir: true });
          else unresolved.push({ path: pathName, dir: false });
        }
        for (let index = 0; index < unresolved.length; index += STAT_BATCH) {
          const slice = unresolved.slice(index, index + STAT_BATCH);
          await Promise.all(
            slice.map(async (entry) => {
              const kind = await kindOf(path.join(root, entry.path));
              if (kind.dir) entry.dir = true;
              if (kind.symlink) entry.symlink = true;
            }),
          );
        }
        return [...entries, ...unresolved].sort((a, b) => a.path.localeCompare(b.path));
      }
      // Read the target, but keep the caller's path so a symlink opens under its own name.
      const { file } = await resolveInProject(root, dir);
      const prefix = dir.split(path.sep).join("/").replace(/\/$/, "");
      const entries = await readdir(file, { withFileTypes: true });
      const listed: IgnoredEntry[] = [];
      for (const entry of entries) {
        if (!visible(entry.name)) continue;
        const kind = await kindOf(path.join(file, entry.name), entry);
        const item: IgnoredEntry = { path: `${prefix}/${entry.name}`, dir: kind.dir };
        if (kind.symlink) item.symlink = true;
        listed.push(item);
      }
      return listed.sort((a, b) => a.path.localeCompare(b.path));
    },

    /** Raw bytes for the viewers. Over `maxBytes` only the size is returned, so a huge file is never loaded. */
    async readFileBytes(name: string, maxBytes: number) {
      const { file } = await resolveInProject(root, name);
      const handle = await open(file);
      try {
        const { size } = await handle.stat();
        return { size, bytes: size <= maxBytes ? await handle.readFile() : undefined };
      } finally {
        await handle.close();
      }
    },

    async readNote(note: string) {
      const { file } = await resolveInProject(root, note);
      return readFile(file, "utf8");
    },

    /** Write a note inside the project. If the file changed since `base`, the disk copy wins. */
    async writeNote(note: string, markdown: string, base: string) {
      const { file, relative } = await resolveInProject(root, note);
      const existing = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return "";
        throw error;
      });
      if (existing !== base && existing !== markdown) {
        written.set(relative, existing);
        return existing;
      }
      const next = keepFrontmatter(existing, markdown);
      written.set(relative, next);
      if (next !== existing) await writeFile(file, next);
      return next;
    },

    /** Fires when a note file changes from outside this `writeNote` call. */
    onNoteChange(listener: (note: string, markdown: string) => void) {
      onChange = listener;
    },

    /** Fires for any visible file change, including a save this process just wrote. */
    onFilesChange(listener: (relative: string) => void) {
      onFiles = listener;
    },

    /** Fires for any path the watcher reports, hidden folders included. Unfiltered and not debounced. Several may listen. */
    onPathChange(listener: (relative: string) => void) {
      pathListeners.push(listener);
    },

    close() {
      watcher.close();
      for (const timer of pending.values()) clearTimeout(timer);
    },
  };
}

/** Generated files nobody opens: Python bytecode and installed packages. */
function isBuildJunk(name: string) {
  return name === "__pycache__" || name === "node_modules" || name === "venv" || name.endsWith(".pyc");
}

/**
 * A path is a directory when its target is one. `lstat` and `Dirent` report the link itself, so a
 * symlink to a directory looks like a file until `stat` follows it. A broken link, a cycle, or a
 * permission error stays a file.
 */
async function kindOf(full: string, entry?: Dirent): Promise<{ dir: boolean; symlink: boolean }> {
  if (entry?.isSymbolicLink()) return followLink(full);
  if (entry?.isDirectory()) return { dir: true, symlink: false };
  if (entry?.isFile()) return { dir: false, symlink: false };
  let link: Awaited<ReturnType<typeof lstat>>;
  try {
    link = await lstat(full);
  } catch {
    return { dir: false, symlink: false };
  }
  if (link.isSymbolicLink()) return followLink(full);
  return { dir: link.isDirectory(), symlink: false };
}

async function followLink(full: string): Promise<{ dir: boolean; symlink: boolean }> {
  try {
    return { dir: (await stat(full)).isDirectory(), symlink: true };
  } catch {
    return { dir: false, symlink: true };
  }
}

/** How many paths to stat at once. One stat per listed file, and a second only when it is a symlink. */
const STAT_BATCH = 64;

/**
 * Git lists a symlink to a directory as a bare path. Those paths move to `symlinks` so the tree shows
 * a folder. A trailing slash is already a real directory (a nested repo) and stays in `files`.
 */
async function classifyPaths(root: string, paths: string[]): Promise<FileList> {
  const files: string[] = [];
  const symlinks: string[] = [];
  for (let index = 0; index < paths.length; index += STAT_BATCH) {
    const slice = paths.slice(index, index + STAT_BATCH);
    const kinds = await Promise.all(
      slice.map(async (rel) => {
        if (rel.endsWith("/")) return { rel, kind: { dir: true, symlink: false } };
        return { rel, kind: await kindOf(path.join(root, rel)) };
      }),
    );
    for (const { rel, kind } of kinds) {
      if (kind.symlink) symlinks.push(rel);
      if (kind.symlink && kind.dir) continue;
      files.push(rel);
    }
  }
  return { files, symlinks };
}

export type Project = Awaited<ReturnType<typeof openProject>>;

/** Relative path of a visible file, or nothing for hidden entries and paths outside the project. */
function relativeVisible(root: string, filename: string): string | undefined {
  const file = path.resolve(root, filename);
  if (!isInside(root, file) || file === root) return;
  const relative = path.relative(root, file);
  if (relative.split(path.sep).some((part) => part.startsWith("."))) return;
  return relative;
}

/** Resolve a path and refuse anything that lands outside the project, including via a symlink. */
export async function resolveInProject(root: string, note: string) {
  if (note.includes("\0")) throw new Error(`Outside the project: ${note}`);
  const requested = path.resolve(root, note);
  if (!isInside(root, requested) || requested === root) throw new Error(`Outside the project: ${note}`);

  const parent = await realpath(path.dirname(requested)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return path.dirname(requested);
    throw error;
  });
  if (!isInside(root, parent)) throw new Error(`Outside the project: ${note}`);

  const joined = path.join(parent, path.basename(requested));
  const file = await realpath(joined).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return joined;
    throw error;
  });
  if (!isInside(root, file)) throw new Error(`Outside the project: ${note}`);
  return { file, relative: path.relative(root, file) };
}

// Targets of directory symlinks that leave the project, per root. Filled on first use.
// A link created later still asks, so an agent cannot symlink its way out after the scan.
const directoryLinkCache = new Map<string, string[]>();

/**
 * Real paths of directory symlinks that leave `root`. The tree shows each link as a folder.
 * Claude Code realpaths the link and then refuses the target unless the session named it.
 * A file symlink is not included: that stays outside.
 */
export function directoryLinkTargets(root: string): string[] {
  let base = root;
  try {
    base = realpathSync(root);
  } catch {
    return [];
  }
  const cached = directoryLinkCache.get(base);
  if (cached) return cached;
  const targets = new Set<string>();
  const listed = gitLinkCandidates(base);
  if (listed) {
    for (const rel of listed) {
      const target = linkTargetOutside(base, path.join(base, rel));
      if (target) targets.add(target);
    }
  } else {
    for (const target of walkLinkTargets(base)) targets.add(target);
  }
  const sorted = [...targets].sort();
  directoryLinkCache.set(base, sorted);
  return sorted;
}

/**
 * Symlinks git already knows, plus untracked paths (those still need a stat).
 * Nothing when git cannot list, so the walk is the fallback.
 */
function gitLinkCandidates(root: string): string[] | undefined {
  try {
    const args = ["-C", root, "-c", "safe.directory=*"];
    const staged = execFileSync("git", [...args, "ls-files", "-z", "--stage"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const others = execFileSync("git", [...args, "ls-files", "-z", "--others", "--exclude-standard"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    // 120000 is a symlink. The path sits after the tab, so a space in the name stays intact.
    const links = staged
      .split("\0")
      .filter((row) => row.startsWith("120000 "))
      .map((row) => row.slice(row.indexOf("\t") + 1))
      .filter(Boolean);
    return [...links, ...others.split("\0").filter((rel) => rel && !rel.endsWith("/"))];
  } catch {
    return undefined;
  }
}

function linkTargetOutside(root: string, full: string): string | undefined {
  try {
    if (!lstatSync(full).isSymbolicLink() || !statSync(full).isDirectory()) return;
    const target = realpathSync(full);
    if (!isInside(root, target)) return target;
  } catch {
    return;
  }
  return;
}

/** No repo yet. Walk the folder, and do not follow a link that already left it. */
function walkLinkTargets(root: string): string[] {
  const targets: string[] = [];
  const seen = new Set<string>();
  const walk = (dir: string) => {
    let here: string;
    try {
      here = realpathSync(dir);
    } catch {
      return;
    }
    if (!isInside(root, here) || seen.has(here)) return;
    seen.add(here);
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || isBuildJunk(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (!entry.isSymbolicLink()) {
        if (entry.isDirectory()) walk(full);
        continue;
      }
      const target = linkTargetOutside(root, full);
      if (target) targets.push(target);
      else {
        try {
          if (statSync(full).isDirectory()) walk(full);
        } catch {
          // A broken link is a file, same as the tree.
        }
      }
    }
  };
  walk(root);
  return targets;
}

export function isInside(root: string, target: string) {
  const relative = path.relative(root, target);
  return (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))
  );
}
