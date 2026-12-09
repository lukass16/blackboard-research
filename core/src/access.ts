import { realpathSync } from "node:fs";
import { readFile, realpath, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { parse } from "smol-toml";
import { isInside, type ProjectConfig } from "./project.js";
import { ACCESS_SCOPES, type AccessScope, type PermissionLevel, type PermissionMode } from "./protocol.js";

/**
 * Where an agent may read besides the open project.
 * The project folder is always in scope and is not listed here.
 * `folders` adds `dirs`. `machine` is the rest of the computer, except credential folders.
 * A write outside the project still follows the permission level.
 */
export type AccessGrant = {
  scope: AccessScope;
  /** Absolute extra folders. Empty unless `scope` is `folders`. */
  dirs: string[];
};

/** What `lilac.toml` stores and Settings shows, including dirs kept while another scope is selected. */
export type StoredAccess = {
  scope: AccessScope;
  dirs: string[];
};

// Same folders the sandbox refuses to let a command read. A machine grant still asks for these.
const CREDENTIALS = [".ssh", ".aws", ".gnupg"];

type AccessProject = { root: string; config: ProjectConfig };

/** Toml shape. Strings, because this is the file before it is checked. */
export type AccessToml = { scope?: string; dirs?: string[] };

/**
 * Read `[access]`. Absent means the project only.
 * A folder inside the project is dropped. It is already the working directory.
 */
export function readAccess(raw: AccessToml | undefined, root: string): StoredAccess {
  const scope = parseScope(raw?.scope);
  if (raw?.dirs !== undefined && !Array.isArray(raw.dirs)) {
    throw new Error("[access] dirs must be a list of folders");
  }
  const dirs: string[] = [];
  for (const item of raw?.dirs ?? []) {
    if (typeof item !== "string") throw new Error("[access] dirs must be a list of folders");
    const dir = normalizeDir(root, item);
    if (dir && !dirs.includes(dir)) dirs.push(dir);
  }
  return { scope, dirs };
}

/** The grant the policy and the harnesses use. Dirs are ignored unless the scope is `folders`. */
export function grantOf(stored: StoredAccess): AccessGrant {
  if (stored.scope === "folders") return { scope: "folders", dirs: stored.dirs };
  return { scope: stored.scope, dirs: [] };
}

/**
 * Absolute folders to hand a harness, Claude Code's `--add-dir`.
 * The whole computer is not a directory list. Those reads are approved by the policy instead,
 * so a harness is not told the disk is one writable workspace.
 */
export function accessDirectories(grant: AccessGrant | undefined): string[] {
  if (grant?.scope !== "folders") return [];
  return grant.dirs;
}

/**
 * True when `raw` is a place this grant allows a read.
 * Relative paths resolve against `root`, the same way a project path does.
 * A symlink is followed, so a link that leaves the grant is not granted.
 */
export function pathGranted(grant: AccessGrant, root: string, raw: string): boolean {
  if (!raw || raw.includes("\0")) return false;
  const target = canonicalPath(path.resolve(root, expandHome(raw.trim())));
  if (grant.scope === "machine") return !isCredential(target);
  if (grant.scope !== "folders") return false;
  return grant.dirs.some((dir) => isInside(dir, target));
}

/** The real file behind a granted path. Refuses a symlink that lands outside the grant. */
export async function resolveReadable(root: string, requested: string, grant: AccessGrant): Promise<string> {
  if (!pathGranted(grant, root, requested)) throw new Error(`Outside the granted folders: ${requested}`);
  const resolved = path.resolve(root, expandHome(requested.trim()));
  const real = await realpath(resolved).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return resolved;
    throw error;
  });
  if (!pathGranted(grant, root, real)) throw new Error(`Outside the granted folders: ${requested}`);
  return real;
}

/**
 * Check a folder the user just added. An existing granted folder is not checked again,
 * so removing one still works after the folder itself is gone.
 */
export async function nextAccess(
  root: string,
  current: StoredAccess,
  patch: { scope?: AccessScope; dirs?: string[] },
): Promise<StoredAccess> {
  if (patch.scope === undefined && patch.dirs === undefined) throw new Error("scope or dirs is required");
  if (patch.scope !== undefined && !(ACCESS_SCOPES as readonly string[]).includes(patch.scope)) {
    throw new Error("[access] scope must be project, folders, or machine");
  }
  const scope = patch.scope ?? current.scope;
  if (!patch.dirs) return { scope, dirs: current.dirs };
  if (!Array.isArray(patch.dirs)) throw new Error("[access] dirs must be a list of folders");
  const dirs: string[] = [];
  for (const input of patch.dirs) {
    const dir = await acceptDir(root, input, current.dirs);
    if (!dirs.includes(dir)) dirs.push(dir);
  }
  return { scope, dirs };
}

/** Rewrite `[access]` and keep the rest of `lilac.toml`, comments included. */
export async function saveAccess(project: AccessProject, stored: StoredAccess): Promise<void> {
  const file = path.join(project.root, "lilac.toml");
  const current = await readFile(file, "utf8").catch(() => "");
  const next = writeAccessToml(current, stored.scope, stored.dirs);
  // A broken edit never lands. The parse is the check.
  parse(next);
  await writeFile(file, next);
  project.config.access = { scope: stored.scope, dirs: stored.dirs };
}

/** `[access]` table. Other tables and comments stay where they are. */
export function writeAccessToml(toml: string, scope: AccessScope, dirs: string[]): string {
  const scopeLine = `scope = ${JSON.stringify(scope)}`;
  const dirsBlock = dirs.length
    ? `dirs = [\n${dirs.map((dir) => `  ${JSON.stringify(dir)},`).join("\n")}\n]`
    : "dirs = []";
  const header = /^\[access\][ \t]*$/m.exec(toml);
  if (!header) {
    const gap = toml === "" || toml.endsWith("\n\n") ? "" : toml.endsWith("\n") ? "\n" : "\n\n";
    return `${toml}${gap}[access]\n${scopeLine}\n${dirsBlock}\n`;
  }
  const start = header.index + header[0].length;
  const rest = toml.slice(start);
  const nextHeader = rest.search(/^\[/m);
  const body = nextHeader < 0 ? rest : rest.slice(0, nextHeader);
  const replaced = replaceAssignment(replaceAssignment(body, "scope", scopeLine), "dirs", dirsBlock);
  return toml.slice(0, start) + replaced + (nextHeader < 0 ? "" : rest.slice(nextHeader));
}

/**
 * Codex sandbox roots for the extra folders.
 * Codex already lets a sandbox read the disk. `writable_roots` is the list it will also write,
 * after lilac has approved the write. The whole computer is not added there.
 * Returns nothing when there is no folder to add, so a profile's `CODEX_CONFIG` stays as written.
 */
export function withCodexAccess(raw: string | undefined, directories: string[]): string | undefined {
  if (directories.length === 0) return undefined;
  const config = objectConfig(raw);
  const sandbox = record(config.sandbox_workspace_write);
  const existing = Array.isArray(sandbox.writable_roots)
    ? sandbox.writable_roots.filter((item): item is string => typeof item === "string")
    : [];
  sandbox.writable_roots = [...new Set([...existing, ...directories])];
  config.sandbox_workspace_write = sandbox;
  return JSON.stringify(config);
}

/**
 * OpenCode reads `permission` at launch. It has no session mode.
 * Full access in Agent is still the string `allow`.
 * A granted folder sets `external_directory` so a read does not ask, and `edit` so a write still does.
 * OpenCode checks `dir/*` for that permission, so the pattern is listed beside `dir/**`.
 * Returns nothing at the default level when the grant is only the project.
 */
export function mergeOpenCodeAccess(
  current: string | undefined,
  mode: PermissionMode,
  level: PermissionLevel,
  grant: AccessGrant | undefined,
): string | undefined {
  const directories = accessDirectories(grant);
  const machine = grant?.scope === "machine";
  if (level !== "full" && directories.length === 0 && !machine) return undefined;
  const config = objectConfig(current, true);
  if (level === "full") {
    // Ask and Plan cannot edit, even when the project is on full access.
    config.permission =
      mode === "agent"
        ? "allow"
        : {
            read: "allow",
            grep: "allow",
            glob: "allow",
            edit: "deny",
            bash: "deny",
            webfetch: "deny",
            websearch: "deny",
            external_directory: "deny",
          };
  }
  if (config.permission === "allow" || (!machine && directories.length === 0)) return JSON.stringify(config);
  const permission = record(config.permission);
  if (machine) {
    permission.external_directory = "allow";
  } else {
    const external = record(permission.external_directory);
    const edit = record(permission.edit);
    const write = mode === "agent" ? "ask" : "deny";
    for (const dir of directories) {
      for (const pattern of [dir, `${dir}/*`, `${dir}/**`]) {
        external[pattern] = "allow";
        // Full access in Ask or Plan already denies every edit.
        if (!(level === "full" && mode !== "agent")) edit[pattern] = write;
      }
    }
    permission.external_directory = external;
    if (Object.keys(edit).length > 0) permission.edit = edit;
  }
  config.permission = permission;
  return JSON.stringify(config);
}

function parseScope(value: unknown): AccessScope {
  if (value === undefined || value === "") return "project";
  if (typeof value === "string" && (ACCESS_SCOPES as readonly string[]).includes(value))
    return value as AccessScope;
  throw new Error("[access] scope must be project, folders, or machine");
}

/** Absolute folder outside the project, or nothing when the path is already inside it. */
function normalizeDir(root: string, raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("\0")) return undefined;
  const real = canonicalPath(path.resolve(root, expandHome(trimmed)));
  if (isInside(canonicalPath(root), real)) return undefined;
  return real;
}

async function acceptDir(root: string, input: string, known: string[]): Promise<string> {
  if (typeof input !== "string") throw new Error("Choose a folder");
  const trimmed = input.trim();
  if (!trimmed || trimmed.includes("\0")) throw new Error("Choose a folder");
  const real = canonicalPath(path.resolve(root, expandHome(trimmed)));
  if (isInside(canonicalPath(root), real)) throw new Error("That folder is already in the project");
  if (!known.includes(real)) {
    const info = await stat(real).catch(() => undefined);
    if (!info?.isDirectory()) throw new Error("Choose a folder");
  }
  return real;
}

function isCredential(target: string): boolean {
  const home = canonicalPath(homedir());
  return CREDENTIALS.some((name) => isInside(canonicalPath(path.join(home, name)), target));
}

function expandHome(raw: string): string {
  if (raw === "~") return homedir();
  if (raw.startsWith("~/") || raw.startsWith("~\\")) return path.join(homedir(), raw.slice(2));
  return raw;
}

/** Follow the longest existing prefix, so a symlink that points out of a grant is outside. */
function canonicalPath(target: string): string {
  let cursor = target;
  const suffix: string[] = [];
  for (;;) {
    try {
      return path.join(realpathSync(cursor), ...suffix);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") return target;
      const parent = path.dirname(cursor);
      if (parent === cursor) return target;
      suffix.unshift(path.basename(cursor));
      cursor = parent;
    }
  }
}

function objectConfig(raw: string | undefined, loose = false): Record<string, unknown> {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw) as unknown;
    if (value && typeof value === "object" && !Array.isArray(value))
      return { ...(value as Record<string, unknown>) };
  } catch (error) {
    if (loose) return {};
    throw error instanceof Error ? error : new Error(String(error));
  }
  if (loose) return {};
  throw new Error("CODEX_CONFIG is not a JSON object");
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return { ...(value as Record<string, unknown>) };
}

/** Replace one assignment in a toml table body. An array value may span lines. */
function replaceAssignment(body: string, key: string, value: string): string {
  const start = body.search(new RegExp(`^${key}[ \\t]*=`, "m"));
  if (start < 0) {
    const gap = body.startsWith("\n") ? "\n" : body.length === 0 ? "\n" : "\n";
    return `${gap}${value}${body.startsWith("\n") || body.length === 0 ? body : `\n${body}`}`;
  }
  let end = body.indexOf("=", start) + 1;
  while (end < body.length && body[end] !== "\n" && body[end] !== "[") end += 1;
  if (body[end] === "[") {
    let depth = 0;
    for (; end < body.length; end += 1) {
      if (body[end] === "[") depth += 1;
      else if (body[end] === "]") {
        depth -= 1;
        if (depth === 0) {
          end += 1;
          break;
        }
      }
    }
  } else {
    const newline = body.indexOf("\n", start);
    end = newline < 0 ? body.length : newline;
  }
  return body.slice(0, start) + value + body.slice(end);
}
