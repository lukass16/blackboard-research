import path from "node:path";
import WebSocket from "ws";
import { followSyncProject, readSyncState } from "../channel/sync.js";
import { PROTOCOL_VERSION } from "../protocol.js";
import { websocketUrl } from "../remote/api.js";
import { agentFor } from "../remote/net.js";
import { pipeSockets } from "../remote/pipe.js";
import {
  CLOSE,
  CORE_STARTING,
  closeMessage,
  type ProjectInfo,
  type ServerFrame,
  type WorkerFacts,
  type WorkerFrame,
} from "../remote/wire.js";
import { connectCore } from "../rpc-client.js";
import type { ProjectCores } from "./cores.js";
import type { WorkerProjects } from "./projects.js";

/**
 * `lilac worker` on the control plane (wire contract §5). It keeps one outbound control socket open; the
 * server sends `stream.open` when an app opens a project here, and the worker dials back a stream socket
 * and pipes it to that project's core on loopback. Nothing on this machine listens for the network.
 */
export type WorkerOptions = {
  server: string;
  token: string;
  projects: WorkerProjects;
  cores: ProjectCores;
  facts: () => Promise<WorkerFacts>;
  /**
   * What a synced project's core needs to reach the platform: the server and a token file. Cores of other
   * projects never get the machine token.
   */
  syncEnv?: NodeJS.ProcessEnv;
  signal: AbortSignal;
  log?: (line: string) => void;
  /** Reconnect backoff: first wait, cap, and how long a connection must last to reset it. */
  backoff?: { firstMs: number; maxMs: number; healthyMs: number };
  /** How long a stream waits for its core before failing as still starting. Under the relay's 15 s. */
  coreWaitMs?: number;
};

const TOO_SLOW = Symbol("too slow");

/** `promise`, or a rejection with `TOO_SLOW` after `ms`. The promise itself carries on. */
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(TOO_SLOW), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** Close codes after which reconnecting cannot help: the person must sign in again or update. */
const FATAL: number[] = [CLOSE.tokenInvalid, CLOSE.revoked, CLOSE.protocolUnsupported, CLOSE.replaced];

/** Run until `signal` aborts (resolves `undefined`) or the server turns this machine away (resolves why). */
export async function runWorker(options: WorkerOptions): Promise<string | undefined> {
  const { server, token, projects, cores, signal, log = () => {}, coreWaitMs = 12_000 } = options;
  const { firstMs, maxMs, healthyMs } = options.backoff ?? {
    firstMs: 1000,
    maxMs: 60_000,
    healthyMs: 60_000,
  };
  const headers = { authorization: `Bearer ${token}` };
  // Agents working right now, per open project, read from each core's `agents/now` pushes.
  const running = new Map<string, { count: number; stop: () => void }>();
  let send: (frame: WorkerFrame) => void = () => {};

  async function projectInfos(): Promise<ProjectInfo[]> {
    const open = new Set(cores.list().map((entry) => entry.project));
    const paths = new Set([...(await projects.list()), ...open]);
    return [...paths].map((dir) => ({
      path: dir,
      name: path.basename(dir),
      open: open.has(dir),
      runningAgents: running.get(dir)?.count ?? 0,
    }));
  }
  const reportProjects = async () => send({ type: "projects", projects: await projectInfos() });

  /** Count `project`'s working agents so Environments can show them. Best effort: a failed watch shows 0. */
  async function watchAgents(project: string, url: string) {
    if (running.has(project)) return;
    const entry = { count: 0, stop: () => {} };
    running.set(project, entry);
    try {
      const client = await connectCore(url);
      const update = (now: unknown[]) => {
        if (now.length === entry.count) return;
        entry.count = now.length;
        void reportProjects();
      };
      entry.stop = () => client.close();
      client.on("agents/now", update);
      update(await client.call("agents/now"));
    } catch {
      running.delete(project);
    }
  }

  /** Start a project's core, giving a synced project's core its credential. */
  async function openCore(project: string) {
    return cores.open(project, (await readSyncState(project)) ? options.syncEnv : undefined);
  }

  /** A joined project's core runs with no app attached: the chat flows through it and its agents run there. */
  function keepRunning(project: string) {
    openCore(project)
      .then((url) => watchAgents(project, url))
      .then(reportProjects)
      .catch((error: Error) => log(`${path.basename(project)}: ${error.message}`));
  }

  const streams = new Set<WebSocket>();

  async function openStream(frame: ServerFrame & { type: "stream.open" }) {
    const fail = (code: string, message: string) =>
      send({ type: "stream.error", streamId: frame.streamId, code, message });
    if (frame.encryption !== "none")
      return fail("unsupported_encryption", `Encryption ${frame.encryption} is not supported`);
    const project = path.resolve(frame.project.path);
    if (!(await projects.allows(project)))
      return fail("not_allowed", `${project} is not a project this worker holds`);
    // The relay waits 15 s for the dial-back. A core still starting then fails this stream and keeps
    // starting; the app asks again.
    let url: string;
    try {
      url = await within(openCore(project), coreWaitMs);
    } catch (error) {
      if (error === TOO_SLOW) return fail("core_starting", CORE_STARTING);
      return fail("core_failed", error instanceof Error ? error.message : String(error));
    }
    void watchAgents(project, url).then(reportProjects);
    // Core first, then the relay (§5). Both sockets get their message handlers before they open: the core
    // greets at once, and the relay flushes what the app sent the moment the stream attaches.
    const core = new WebSocket(url);
    const relay = new Promise<WebSocket>((resolve, reject) => {
      core.once("error", reject);
      core.once("open", () => {
        const route = `/v1/worker/streams/${encodeURIComponent(frame.streamId)}`;
        const socket = new WebSocket(websocketUrl(server, route), { headers, agent: agentFor(server) });
        streams.add(socket);
        socket.once("close", () => streams.delete(socket));
        resolve(socket);
      });
    });
    relay.catch((error: Error) => fail("core_failed", error.message));
    pipeSockets(core, relay);
  }

  async function answer(frame: ServerFrame & { type: "request" }) {
    const params = frame.params as { name?: string; path?: string; gitUrl?: string; projectId?: string };
    const info = (dir: string): { project: ProjectInfo } => ({
      project: { path: dir, name: path.basename(dir), open: false, runningAgents: 0 },
    });
    try {
      let result: object;
      if (frame.method === "project.create")
        result = info(await projects.create(params.name ?? "", params.path));
      else if (frame.method === "project.clone") {
        // Joining twice must not make a second machine of the same project: its agents would run twice.
        let folder: string | undefined;
        for (const dir of params.projectId ? await projects.list() : [])
          if ((await readSyncState(dir))?.project === params.projectId) folder = dir;
        if (!folder) {
          folder = await projects.clone(params.gitUrl ?? "", params.name, params.path);
          // Joining a synced project: this clone becomes another machine of it, and its core stays up.
          if (params.projectId) await followSyncProject(folder, server, params.projectId);
        }
        if (params.projectId) keepRunning(folder);
        result = info(folder);
      } else if (frame.method === "project.close") {
        const dir = path.resolve(params.path ?? "");
        running.get(dir)?.stop();
        running.delete(dir);
        await cores.close(dir);
        result = {};
      } else {
        return send({
          type: "response",
          id: frame.id,
          error: { code: "unknown_method", message: frame.method },
        });
      }
      // The list goes first, so it is current by the time the server answers the app.
      await reportProjects();
      send({ type: "response", id: frame.id, result });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      send({ type: "response", id: frame.id, error: { code: "failed", message } });
    }
  }

  /** One control connection, from dial to close. Resolves with the close code and how long it lasted. */
  async function connectOnce(): Promise<{ code: number; reason: string; lastedMs: number }> {
    const facts = await options.facts();
    const url = websocketUrl(server, "/v1/worker/connect");
    const socket = new WebSocket(url, { headers, agent: agentFor(server) });
    let openedAt = 0;
    let heartbeatSeconds = 25;
    let silence: ReturnType<typeof setTimeout> | undefined;
    // Nothing heard for three heartbeats: the connection is dead even if TCP has not noticed.
    const listen = () => {
      clearTimeout(silence);
      silence = setTimeout(() => socket.terminate(), 3 * heartbeatSeconds * 1000);
    };
    const abort = () => socket.close(1000);
    signal.addEventListener("abort", abort, { once: true });

    socket.on("open", async () => {
      openedAt = Date.now();
      listen();
      send = (frame) => socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify(frame));
      send({ type: "hello", protocolVersion: PROTOCOL_VERSION, facts, projects: await projectInfos() });
      log(`connected to ${server}`);
    });
    socket.on("message", (data) => {
      listen();
      let frame: ServerFrame;
      try {
        frame = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (frame.type === "welcome") heartbeatSeconds = frame.heartbeatSeconds;
      else if (frame.type === "ping") send({ type: "pong" });
      else if (frame.type === "stream.open") void openStream(frame);
      else if (frame.type === "request") void answer(frame);
    });
    // A server that refuses the upgrade itself (401, 403) means the same as closing with 4001 or 4003.
    let refused: number | undefined;
    socket.on("unexpected-response", (_request, response) => {
      refused =
        response.statusCode === 401 ? CLOSE.tokenInvalid : response.statusCode === 403 ? CLOSE.revoked : 1006;
      socket.terminate();
    });
    socket.on("error", (error) => log(`connection error: ${error.message}`));
    return new Promise((resolve) =>
      socket.on("close", (code, reason) => {
        clearTimeout(silence);
        signal.removeEventListener("abort", abort);
        send = () => {};
        resolve({
          code: refused ?? code,
          reason: reason.toString(),
          lastedMs: openedAt ? Date.now() - openedAt : 0,
        });
      }),
    );
  }

  let delay = firstMs;
  // Synced projects run whenever the worker does, so the chat reaches them with no app open.
  for (const dir of await projects.list()) if (await readSyncState(dir)) keepRunning(dir);
  try {
    while (!signal.aborted) {
      const { code, reason, lastedMs } = await connectOnce();
      if (signal.aborted) break;
      if (FATAL.includes(code)) return closeMessage(code, reason);
      if (lastedMs >= healthyMs) delay = firstMs;
      // ±20% jitter, so many workers do not all reconnect in the same second after a server restart.
      const wait = Math.round(delay * (0.8 + Math.random() * 0.4));
      log(`disconnected (${code}); reconnecting in ${Math.round(wait / 1000)} s`);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, wait);
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
      });
      delay = Math.min(delay * 2, maxMs);
    }
  } finally {
    // Apps see "the environment went offline" rather than their core vanishing.
    for (const stream of streams) stream.close(CLOSE.environmentOffline, "lilac worker stopped");
    for (const entry of running.values()) entry.stop();
    await cores.closeAll();
  }
}
