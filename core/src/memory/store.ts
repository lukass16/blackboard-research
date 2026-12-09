import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { MemoryFile, MemoryScope, MemoryTarget, MemoryVersion } from "../protocol.js";

/**
 * One folder per agent, `.lilac/memory/<Agent>/`, and only that agent loads it. Plain Markdown, so a
 * person can read and edit every file. Lilac does every write: the agent never needs file access here.
 *
 *   memory.md          still true next week
 *   notepad.md         true today
 *   topics/<slug>.md   detail too long for memory; the agent sees titles, opens one when needed
 *   threads/<id>.md    what matters only inside one thread
 *   .history/          every replaced version
 */

export type { MemoryScope };
/** One file of one agent's memory. */
export type MemoryRef = MemoryTarget;

/** One table drives path, limit and naming for every scope. Limits are characters (about four a token). */
const SCOPES: Record<MemoryScope, { limit: number; named: boolean; file: (name: string) => string }> = {
  memory: { limit: 8000, named: false, file: () => "memory.md" },
  notepad: { limit: 4000, named: false, file: () => "notepad.md" },
  topic: { limit: 12000, named: true, file: (name) => path.join("topics", `${name}.md`) },
  thread: { limit: 4000, named: true, file: (name) => path.join("threads", `${name}.md`) },
};

export const memoryLimit = (scope: MemoryScope) => SCOPES[scope].limit;

/** A scope the agent may name in a tool call. */
export const isMemoryScope = (value: unknown): value is MemoryScope =>
  typeof value === "string" && value in SCOPES;

// An agent name is one folder name. The same shape the roster allows.
const AGENT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** `.lilac/memory/<agent>/`. Shared, like profiles: not a worktree's copy. */
export function memoryDir(root: string, agent: string) {
  if (!AGENT_NAME.test(agent)) throw new Error(`agent name "${agent}" cannot be a memory folder`);
  return path.join(root, ".lilac", "memory", agent);
}

/** A topic title or thread id as a file name: lowercase words joined by hyphens. */
const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);

function fileOf(root: string, { agent, scope, name }: MemoryRef) {
  const { named, file } = SCOPES[scope];
  if (!named) return path.join(memoryDir(root, agent), file(""));
  const slug = slugOf(name ?? "");
  if (!slug) throw new Error(`${scope} needs a name`);
  return path.join(memoryDir(root, agent), file(slug));
}

/** A memory file from before folders (`<Agent>.md`) moves in once, the first time it is read. */
async function adoptLegacyMemory(root: string, agent: string) {
  const legacy = path.join(root, ".lilac", "memory", `${agent}.md`);
  const target = path.join(memoryDir(root, agent), "memory.md");
  await mkdir(path.dirname(target), { recursive: true });
  await rename(legacy, target);
}

export async function readMemory(root: string, agent: string, scope: MemoryScope = "memory", name?: string) {
  const file = fileOf(root, { agent, scope, name });
  try {
    return await readFile(file, "utf8");
  } catch {
    if (scope !== "memory") return "";
    // Only the first read after an upgrade finds a legacy file; any other miss is just no memory yet.
    return adoptLegacyMemory(root, agent).then(
      () => readFile(file, "utf8").catch(() => ""),
      () => "",
    );
  }
}

/** A save the file cannot hold. It says why and carries the text, so the agent can shorten it in the same turn. */
const refuse = (ref: MemoryRef, size: number, current: string) =>
  new Error(
    `The ${ref.scope}${ref.name ? ` file "${ref.name}"` : ""} would be ${size} characters, over its limit of ${SCOPES[ref.scope].limit}. ` +
      `Merge, shorten or drop something with rewrite_memory first. It now reads:\n\n${current}`,
  );

/** Add one line. A line that would pass the limit is refused, so the agent has to prune first. */
export async function appendMemory(root: string, ref: MemoryRef, text: string) {
  const line = text.trim();
  if (!line) throw new Error("Need text to remember");
  const current = await readMemory(root, ref.agent, ref.scope, ref.name);
  const next = `${current.trimEnd()}${current.trim() ? "\n" : ""}${line}\n`;
  if (next.length > SCOPES[ref.scope].limit) throw refuse(ref, next.length, current);
  const file = fileOf(root, ref);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, next);
  return { size: next.length, limit: SCOPES[ref.scope].limit };
}

/** Replace a whole file. The old version goes to `.history/` first, so no rewrite loses anything. */
export async function rewriteMemory(root: string, ref: MemoryRef, text: string, now = Date.now()) {
  const next = text.trim() ? `${text.trim()}\n` : "";
  if (next.length > SCOPES[ref.scope].limit)
    throw refuse(ref, next.length, await readMemory(root, ref.agent, ref.scope, ref.name));
  const file = fileOf(root, ref);
  const before = await readFile(file, "utf8").catch(() => undefined);
  await mkdir(path.dirname(file), { recursive: true });
  if (before !== undefined) {
    const history = path.join(memoryDir(root, ref.agent), ".history");
    await mkdir(history, { recursive: true });
    // Two rewrites in one millisecond must not overwrite each other's copy, so a taken name moves on.
    for (let at = now; ; at++) {
      const stamp = new Date(at).toISOString().replace(/[:.]/g, "-");
      const copy = path.join(history, `${stamp}-${ref.scope}${ref.name ? `-${slugOf(ref.name)}` : ""}.md`);
      const written = await writeFile(copy, before, { flag: "wx" }).then(
        () => true,
        (error: NodeJS.ErrnoException) => (error.code === "EEXIST" ? false : Promise.reject(error)),
      );
      if (written) break;
    }
  }
  await writeFile(file, next);
  return { size: next.length, limit: SCOPES[ref.scope].limit };
}

/** The agent's topic files, as the index it sees: the slug and the first line. */
export async function listTopics(root: string, agent: string) {
  const dir = path.join(memoryDir(root, agent), "topics");
  const files = (await readdir(dir).catch(() => [])).filter((file) => file.endsWith(".md")).sort();
  return Promise.all(
    files.map(async (file) => {
      const text = await readFile(path.join(dir, file), "utf8").catch(() => "");
      const title = text.split("\n").find((line) => line.trim()) ?? "";
      return { name: file.slice(0, -3), title: title.replace(/^#+\s*/, "").trim() };
    }),
  );
}

/** The ids of the agent's thread notes. */
export async function listThreadNotes(root: string, agent: string) {
  const files = await readdir(path.join(memoryDir(root, agent), "threads")).catch(() => []);
  return files.filter((file) => file.endsWith(".md")).map((file) => file.slice(0, -3));
}

/** Move one file out of memory into `dir` (a Dream's backup), so the notes are kept but no longer loaded. */
export async function moveMemory(root: string, ref: MemoryRef, dir: string) {
  await mkdir(dir, { recursive: true });
  await rename(fileOf(root, ref), path.join(dir, `${ref.scope}-${slugOf(ref.name ?? "")}.md`));
}

/** Every file the agent has, for the Context tab: memory and notepad always, then topics and thread notes. */
export async function listMemoryFiles(root: string, agent: string): Promise<MemoryFile[]> {
  const describe = async (scope: MemoryScope, name?: string): Promise<MemoryFile> => {
    const file = fileOf(root, { agent, scope, name });
    const [text, info] = await Promise.all([
      readMemory(root, agent, scope, name),
      stat(file).catch(() => undefined),
    ]);
    const title = text.split("\n").find((line) => line.trim()) ?? "";
    return {
      scope,
      ...(name ? { name } : {}),
      title: title.replace(/^#+\s*/, "").trim(),
      size: text.length,
      limit: SCOPES[scope].limit,
      ...(info ? { saved: info.mtimeMs } : {}),
    };
  };
  const named = async (scope: "topic" | "thread", folder: string) =>
    (await readdir(path.join(memoryDir(root, agent), folder)).catch(() => []))
      .filter((file) => file.endsWith(".md"))
      .sort()
      .map((file) => describe(scope, file.slice(0, -3)));
  return Promise.all([
    describe("memory"),
    describe("notepad"),
    ...(await named("topic", "topics")),
    ...(await named("thread", "threads")),
  ]);
}

// `<ISO time with dashes>-<scope>[-<name>].md`, as `rewriteMemory` writes it.
const VERSION = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z-(.+)\.md$/;

/** The replaced versions of one file, newest first. */
export async function listVersions(root: string, ref: MemoryRef): Promise<MemoryVersion[]> {
  const suffix = `${ref.scope}${ref.name ? `-${slugOf(ref.name)}` : ""}`;
  const files = await readdir(path.join(memoryDir(root, ref.agent), ".history")).catch(() => []);
  return files
    .flatMap((id) => {
      const match = VERSION.exec(id);
      if (!match || match[6] !== suffix) return [];
      const [, day, hour, minute, second, ms] = match;
      return [{ id, at: Date.parse(`${day}T${hour}:${minute}:${second}.${ms}Z`) }];
    })
    .sort((a, b) => b.at - a.at);
}

/** Put an older version back. What it replaces is kept too. */
export async function restoreMemory(root: string, ref: MemoryRef, version: string, now = Date.now()) {
  if (!(await listVersions(root, ref)).some((item) => item.id === version))
    throw new Error("not a version of this file");
  const text = await readFile(path.join(memoryDir(root, ref.agent), ".history", version), "utf8");
  await rewriteMemory(root, ref, text, now);
  return { text };
}

/** What an agent is given at the start of a session. */
export type AgentMemory = { memory: string; notepad: string; topics: { name: string; title: string }[] };

export async function loadMemory(root: string, agent: string): Promise<AgentMemory> {
  const [memory, notepad, topics] = await Promise.all([
    readMemory(root, agent),
    readMemory(root, agent, "notepad"),
    listTopics(root, agent),
  ]);
  return { memory, notepad, topics };
}

/** A rename carries the folder along, so the new name keeps its memory. */
export async function renameMemory(root: string, from: string, to: string) {
  if (from === to) return;
  await rename(memoryDir(root, from), memoryDir(root, to)).catch(() => {});
}
