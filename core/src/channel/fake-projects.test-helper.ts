import { ApiError } from "../remote/api.js";
import type {
  Machine,
  SyncLine,
  SyncPatch,
  SyncProject,
  SyncPull,
  SyncSend,
  SyncSent,
} from "../remote/wire.js";

/**
 * A fake of the platform's project routes (`internal/project-sync-contract.md`, P1) for tests: create, read
 * and delete a project, send lines (a known id is skipped, new ones are numbered in order) and pull lines
 * after a number with a long-poll `wait`. P2: `patchSyncProject` sets home and placements (home is any machine of
 * the user, a placed machine must be an environment, `rev` bumps) and `machines` lists them. In memory, with the
 * contract's errors. `offline` makes every call fail the way a lost network does.
 */
export type FakeProjects = ReturnType<typeof startFakeProjects>;

type Stored = { project: SyncProject; lines: SyncLine[]; waiters: Set<() => void> };

/** `holdMs` caps how long an empty pull is held, whatever `wait` says, so tests stay fast. */
export function startFakeProjects({ holdMs = 40 } = {}) {
  const projects = new Map<string, Stored>();
  const server = { offline: false, sends: 0 };
  const machines = new Map<string, Machine>();

  const open = (id: string): Stored => {
    if (server.offline) throw new TypeError("fetch failed");
    const stored = projects.get(id);
    if (!stored) throw new ApiError(404, "not_found", "No such project");
    return stored;
  };

  const remote = {
    createSyncProject: async (name: string): Promise<SyncProject> => {
      if (server.offline) throw new TypeError("fetch failed");
      const now = new Date().toISOString();
      const project: SyncProject = {
        id: `proj_${projects.size + 1}`,
        name,
        seq: 0,
        createdAt: now,
        updatedAt: now,
        home: null,
        placements: {},
        rev: 0,
      };
      projects.set(project.id, { project, lines: [], waiters: new Set() });
      return { ...project };
    },
    syncProject: async (id: string) => {
      const { project } = open(id);
      return { ...project, placements: { ...project.placements } };
    },
    patchSyncProject: async (id: string, body: SyncPatch): Promise<SyncProject> => {
      const { project } = open(id);
      if (body.home !== undefined && body.home !== null && !machines.has(body.home))
        throw new ApiError(400, "bad_request", "home must be one of your machines");
      for (const where of Object.values(body.placements ?? {}))
        if (where !== null && !machines.get(where)?.isEnvironment)
          throw new ApiError(400, "bad_request", "an agent can only be placed on an environment");
      if (body.name !== undefined) project.name = body.name;
      if (body.home !== undefined) project.home = body.home;
      for (const [agent, where] of Object.entries(body.placements ?? {})) {
        if (where === null) delete project.placements[agent];
        else project.placements[agent] = where;
      }
      if (body.home !== undefined || body.placements) project.rev += 1;
      return { ...project, placements: { ...project.placements } };
    },
    deleteSyncProject: async (id: string) => {
      const stored = open(id);
      projects.delete(id);
      for (const wake of stored.waiters) wake();
    },
    sendLines: async (id: string, body: SyncSend): Promise<SyncSent> => {
      const stored = open(id);
      server.sends += 1;
      if (body.lines.length < 1 || body.lines.length > 500)
        throw new ApiError(400, "bad_request", "1 to 500 lines");
      let added = 0;
      for (const line of body.lines) {
        if (stored.lines.some((known) => known.id === line.id)) continue;
        added += 1;
        stored.lines.push({ ...line, seq: stored.lines.length + 1, receivedAt: new Date().toISOString() });
      }
      stored.project.seq = stored.lines.length;
      for (const wake of stored.waiters) wake();
      return { seq: stored.project.seq, added };
    },
    pullLines: async (id: string, after: number, wait = 0, limit = 500): Promise<SyncPull> => {
      const stored = open(id);
      const newer = () => stored.lines.filter((line) => line.seq > after).slice(0, limit);
      if (newer().length === 0 && wait > 0)
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            stored.waiters.delete(done);
            resolve();
          };
          const timer = setTimeout(done, holdMs);
          stored.waiters.add(done);
        });
      if (server.offline) throw new TypeError("fetch failed");
      return { seq: stored.project.seq, lines: newer() };
    },
  };

  return {
    remote,
    /** The calls as one machine makes them: `machines` marks it as the current one. */
    as: (machine: string) => ({
      ...remote,
      machines: async (): Promise<Machine[]> =>
        [...machines.values()].map((item) => ({ ...item, current: item.id === machine })),
    }),
    addMachine: (id: string, name: string, isEnvironment: boolean) =>
      machines.set(id, {
        id,
        name,
        client: isEnvironment ? "cli" : "app",
        createdAt: new Date().toISOString(),
        lastSeenAt: null,
        online: true,
        isEnvironment,
        current: false,
      }),
    server,
    /** The lines the platform holds for a project, in its order. */
    lines: (id: string) => projects.get(id)?.lines ?? [],
  };
}
