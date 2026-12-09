import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { McpServer } from "@agentclientprotocol/sdk";
import { parse } from "smol-toml";
import { rosterFromConfig } from "../channel/roster.js";
import { appConfigDir, type Keys } from "../models/keys.js";
import type { Project, ProjectConfig } from "../project.js";
import type { McpDraft, McpScope, McpServerInfo, McpSignIn } from "../protocol.js";
import type { Terminals } from "../terminal.js";
import { loginShellLine, planLoginMarker } from "./login.js";
import {
  buildMcpServers,
  mcpSignInPlan,
  parseMcpEntry,
  remoteNote,
  removeToolTable,
  specRecord,
  specSecrets,
  writeToolTable,
} from "./mcp.js";
import { MCP_PRESETS } from "./mcp-presets.js";
import { probeMcp } from "./mcp-probe.js";

/**
 * User servers live in the app config dir. Project servers live in `lilac.toml`.
 * One builder feeds every session. A project server hides a user server of the same name.
 */

type UserFile = { servers?: Record<string, unknown> };

export function openMcp({
  project,
  keys,
  file = path.join(appConfigDir(), "mcp.json"),
}: {
  project: Project;
  keys: Keys;
  file?: string;
}) {
  // One writer at a time, so a toggle and a save cannot tear the file.
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(task: () => Promise<T>) => {
    const run = queue.then(task, task);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  async function readUser(): Promise<Record<string, unknown>> {
    const text = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return "";
      throw error;
    });
    if (!text.trim()) return {};
    const parsed = JSON.parse(text) as UserFile;
    return parsed.servers ?? {};
  }

  async function writeUser(servers: Record<string, unknown>) {
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const temp = `${file}.${process.pid}.tmp`;
    await writeFile(temp, `${JSON.stringify({ servers }, null, 2)}\n`, { mode: 0o600 });
    await chmod(temp, 0o600);
    await rename(temp, file);
  }

  function roster() {
    try {
      return rosterFromConfig(project.config);
    } catch {
      return [];
    }
  }

  async function describe(
    name: string,
    scope: McpScope,
    raw: unknown,
    overridden: boolean,
  ): Promise<McpServerInfo | undefined> {
    let parsed: ReturnType<typeof parseMcpEntry>;
    try {
      parsed = parseMcpEntry(raw);
    } catch {
      return undefined;
    }
    if (!parsed.ok) return undefined;
    const spec = parsed.spec;
    const secrets = await Promise.all(
      specSecrets(spec).map(async (secret) => ({
        name: secret,
        source: (await keys.find(secret).catch(() => undefined))?.source ?? null,
      })),
    );
    return {
      name,
      scope,
      enabled: spec.enabled,
      transport: spec.transport,
      command: spec.transport === "stdio" ? spec.command : undefined,
      args: spec.transport === "stdio" ? spec.args : [],
      url: spec.transport === "stdio" ? undefined : spec.url,
      env: spec.transport === "stdio" ? spec.env : {},
      headers: spec.transport === "stdio" ? {} : spec.headers,
      agents: spec.agents ?? [],
      secrets,
      overridden,
      note: spec.transport === "stdio" ? undefined : remoteNote(spec.transport, spec.agents, roster()),
    };
  }

  async function list(): Promise<McpServerInfo[]> {
    const user = await readUser();
    const projectTools = project.config.tools ?? {};
    const rows: McpServerInfo[] = [];
    for (const [name, raw] of Object.entries(user)) {
      const info = await describe(name, "user", raw, name in projectTools);
      if (info) rows.push(info);
    }
    for (const [name, raw] of Object.entries(projectTools)) {
      const info = await describe(name, "project", raw, false);
      if (info) rows.push(info);
    }
    return rows.sort((a, b) => a.name.localeCompare(b.name) || a.scope.localeCompare(b.scope));
  }

  async function rawOf(name: string, scope: McpScope) {
    return scope === "user" ? (await readUser())[name] : project.config.tools?.[name];
  }

  async function resolveMap(tools: Record<string, unknown>) {
    const names = new Set<string>();
    for (const raw of Object.values(tools)) {
      try {
        const parsed = parseMcpEntry(raw);
        if (parsed.ok) for (const name of specSecrets(parsed.spec)) names.add(name);
      } catch {
        // A raw token in an old file is ignored here. Save already refuses a new one.
      }
    }
    const values = new Map<string, string>();
    for (const name of names) {
      const found = await keys.find(name).catch(() => undefined);
      if (found?.key) values.set(name, found.key);
    }
    return (name: string) => values.get(name);
  }

  async function rewriteProject(edit: (toml: string) => string) {
    const tomlFile = path.join(project.root, "lilac.toml");
    const current = await readFile(tomlFile, "utf8").catch(() => "");
    const next = edit(current);
    // A broken edit never lands. Parsing also shows that a secret was not written.
    const config = parse(next) as ProjectConfig;
    await writeFile(tomlFile, next);
    project.config.tools = config.tools;
  }

  async function saveDraft(draft: McpDraft) {
    const name = draft.name.trim();
    const parsed = parseMcpEntry({
      enabled: draft.enabled,
      agents: draft.agents,
      command: draft.transport === "stdio" ? draft.command : undefined,
      args: draft.transport === "stdio" ? draft.args : undefined,
      env: draft.transport === "stdio" ? draft.env : undefined,
      url: draft.transport === "stdio" ? undefined : draft.url,
      transport: draft.transport === "sse" ? "sse" : undefined,
      headers: draft.transport === "stdio" ? undefined : draft.headers,
    });
    if (!parsed.ok) throw new Error(parsed.reason);
    if (draft.scope === "user") {
      const servers = await readUser();
      servers[name] = specRecord(parsed.spec);
      await writeUser(servers);
    } else {
      await rewriteProject((toml) => writeToolTable(toml, name, parsed.spec));
    }
    return list();
  }

  return {
    /** User servers, then project servers of the same name. Secrets are filled in here only. */
    async acpServers(agent: string): Promise<McpServer[]> {
      const tools = { ...(await readUser()), ...(project.config.tools ?? {}) };
      return buildMcpServers(tools, agent, await resolveMap(tools)).servers;
    },

    async list() {
      return {
        servers: await list(),
        agents: roster().map((member) => member.name),
        presets: [...MCP_PRESETS],
      };
    },

    save(draft: McpDraft) {
      return enqueue(() => saveDraft(draft));
    },

    remove(name: string, scope: McpScope) {
      return enqueue(async () => {
        if (scope === "user") {
          const servers = await readUser();
          delete servers[name];
          await writeUser(servers);
        } else {
          await rewriteProject((toml) => removeToolTable(toml, name));
        }
        return list();
      });
    },

    async test(name: string, scope: McpScope) {
      const raw = await rawOf(name, scope);
      if (!raw) return { ok: false, tools: [], message: "No such server" };
      let parsed: ReturnType<typeof parseMcpEntry>;
      try {
        parsed = parseMcpEntry(raw);
      } catch (error) {
        return { ok: false, tools: [], message: error instanceof Error ? error.message : "invalid server" };
      }
      if (!parsed.ok) return { ok: false, tools: [], message: parsed.reason };
      if (!parsed.spec.enabled) return { ok: false, tools: [], message: "This server is off" };
      const agent = parsed.spec.agents?.[0] ?? roster()[0]?.name ?? "Lead";
      const built = buildMcpServers({ [name]: raw }, agent, await resolveMap({ [name]: raw }));
      const problem = built.problems.find((item) => item.name === name);
      const server = built.servers[0];
      if (!server) return { ok: false, tools: [], message: problem?.reason ?? "This server is off" };
      const secrets =
        "type" in server && (server.type === "http" || server.type === "sse")
          ? server.headers.map((item) => item.value)
          : "env" in server
            ? server.env.map((item) => item.value)
            : [];
      return probeMcp(server, { secrets });
    },

    /** Type the harness sign-in into the project terminal. The line has the URL, never a token. */
    async signIn(name: string, scope: McpScope, harness: McpSignIn, terminals: Terminals) {
      const raw = await rawOf(name, scope);
      const parsed = raw ? parseMcpEntry(raw) : undefined;
      if (!parsed?.ok || parsed.spec.transport === "stdio") {
        return { hint: "Sign-in is for a remote server. A stdio server uses its command." };
      }
      const plan = mcpSignInPlan(harness, name, parsed.spec.url, parsed.spec.transport);
      if (!plan.line) return { hint: plan.hint };
      const { line, mark } = loginShellLine(plan.line, planLoginMarker());
      const { id } = await terminals.run(line, mark, () => {});
      return { id, hint: plan.hint };
    },
  };
}

export type McpConfig = ReturnType<typeof openMcp>;
