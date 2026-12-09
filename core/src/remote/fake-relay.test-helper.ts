import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type WebSocket from "ws";
import { WebSocketServer } from "ws";
import {
  closeReason,
  type Environment,
  type ProjectInfo,
  type ServerFrame,
  type WorkerFacts,
  type WorkerFrame,
} from "./wire.js";

/**
 * A fake control plane for tests: the routes and sockets of the wire contract that the app and the
 * worker use, in memory, on a loopback port. One user. Tokens are `token-<machine>`.
 */
export type FakeRelay = Awaited<ReturnType<typeof startFakeRelay>>;

type Worker = { socket: WebSocket; facts?: WorkerFacts; projects: ProjectInfo[]; protocolVersion?: number };
type Stream = {
  app: WebSocket;
  buffer: Array<{ data: WebSocket.RawData; binary: boolean }>;
  worker?: WebSocket;
  deadline: ReturnType<typeof setTimeout>;
};

/** `dialSeconds`: how long the worker has to dial a stream back (15 s in the contract). */
export async function startFakeRelay({ heartbeatSeconds = 25, dialSeconds = 15 } = {}) {
  const machines = new Map<string, { name: string; revoked?: boolean }>();
  const workers = new Map<string, Worker>();
  const streams = new Map<string, Stream>();
  const tickets = new Map<string, string>();
  const pending = new Map<string, (frame: WorkerFrame & { type: "response" }) => void>();
  const logins = new Map<string, { userCode: string; approved?: boolean; collected?: boolean }>();
  const workerFrames: WorkerFrame[] = [];
  let origin = "";

  const machineOf = (req: IncomingMessage) => {
    const id = req.headers.authorization?.match(/^Bearer token-(.+)$/)?.[1];
    return id && machines.has(id) && !machines.get(id)?.revoked ? id : undefined;
  };
  const send = (res: ServerResponse, status: number, body?: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };
  const environment = (id: string): Environment => {
    const worker = workers.get(id);
    return {
      id,
      name: machines.get(id)?.name ?? id,
      kind: worker?.facts?.scheduler ? "cluster" : "machine",
      online: !!worker,
      lastSeenAt: null,
      protocolVersion: worker?.protocolVersion ?? null,
      facts: worker?.facts ?? null,
      projects: worker?.projects ?? [],
      runningAgents: worker?.projects.reduce((sum, project) => sum + project.runningAgents, 0) ?? 0,
    };
  };
  const request = (id: string, method: string, params: Record<string, unknown>) =>
    new Promise<WorkerFrame & { type: "response" }>((resolve) => {
      const requestId = `req_${randomUUID()}`;
      pending.set(requestId, resolve);
      workers
        .get(id)
        ?.socket.send(
          JSON.stringify({ type: "request", id: requestId, method, params } satisfies ServerFrame),
        );
    });

  const http = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    const url = new URL(req.url ?? "/", origin);
    const route = `${req.method} ${url.pathname}`;
    if (route === "GET /v1/meta")
      return send(res, 200, {
        service: "lilac-control-plane",
        apiVersion: 1,
        protocol: { current: 2, min: 1 },
        siteUrl: origin,
      });
    if (route === "POST /v1/login/start") {
      const deviceCode = `device-${randomUUID()}`;
      logins.set(deviceCode, { userCode: "BCDF-GHJK" });
      return send(res, 200, {
        deviceCode,
        userCode: "BCDF-GHJK",
        verificationUrl: `${origin}/device`,
        verificationUrlComplete: `${origin}/device?code=BCDF-GHJK`,
        expiresIn: 600,
        interval: 1,
      });
    }
    if (route === "POST /v1/login/poll") {
      const login = logins.get(body.deviceCode);
      if (!login) return send(res, 404, { error: "not_found", message: "Unknown device code" });
      if (login.collected) return send(res, 200, { status: "expired" });
      if (!login.approved) return send(res, 200, { status: "pending" });
      login.collected = true;
      const id = `mach_${machines.size + 1}`;
      machines.set(id, { name: "approved" });
      return send(res, 200, { status: "approved", machineId: id, token: `token-${id}`, userId: "user_1" });
    }
    const caller = machineOf(req);
    if (!caller) return send(res, 401, { error: "unauthorized", message: "Sign in again" });
    if (route === "GET /v1/me") return send(res, 200, { userId: "user_1", machineId: caller });
    if (route === "GET /v1/environments") return send(res, 200, [...workers.keys()].map(environment));
    const revoke = url.pathname.match(/^\/v1\/machines\/([^/]+)$/);
    if (req.method === "DELETE" && revoke) {
      const machine = machines.get(revoke[1]);
      if (!machine) return send(res, 404, { error: "not_found", message: "No such machine" });
      machine.revoked = true;
      workers.get(revoke[1])?.socket.close(4003, "revoked");
      return send(res, 204);
    }
    const env = url.pathname.match(/^\/v1\/environments\/([^/]+)\/(streams|projects|projects\/close)$/);
    if (req.method === "POST" && env) {
      const [, id, what] = env;
      if (!workers.has(id))
        return send(res, 409, { error: "environment_offline", message: "The environment is offline" });
      if (what === "streams") {
        const streamId = `str_${randomUUID()}`;
        const ticket = randomUUID();
        tickets.set(ticket, `${id} ${streamId} ${body.project.path}`);
        return send(res, 201, {
          streamId,
          url: `${origin.replace("http", "ws")}/v1/streams/connect?ticket=${ticket}`,
          expiresIn: 60,
        });
      }
      // Joining a synced project (contract P2): it needs a git remote, and a worker on protocol 2.
      if (what === "projects" && body.projectId) {
        if (!body.gitUrl)
          return send(res, 400, {
            error: "bad_request",
            message: "A project needs a git remote to be joined",
          });
        if ((workers.get(id)?.protocolVersion ?? 1) < 2)
          return send(res, 409, { error: "worker_too_old", message: "The worker must be updated" });
      }
      const method =
        what === "projects/close" ? "project.close" : body.gitUrl ? "project.clone" : "project.create";
      const answer = await request(id, method, body);
      return answer.error
        ? send(res, 422, { error: "worker_error", message: answer.error.message })
        : send(res, what === "projects" ? 201 : 200, answer.result);
    }
    send(res, 404, { error: "not_found", message: route });
  });

  const wss = new WebSocketServer({ noServer: true });
  /** Close `other` the way `closed` was closed, as the contract says. */
  const mirror = (other: WebSocket | undefined, code: number, reason: Buffer) =>
    other?.close(code === 1000 || (code >= 4000 && code < 5000) ? code : 1001, reason.toString());

  http.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", origin);
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (url.pathname === "/v1/streams/connect") {
        const entry = tickets.get(url.searchParams.get("ticket") ?? "");
        if (!entry) return ws.close(4004, "ticket");
        tickets.delete(url.searchParams.get("ticket") ?? "");
        const [id, streamId, path] = entry.split(" ");
        const worker = workers.get(id);
        if (!worker) return ws.close(4011, "offline");
        const stream: Stream = {
          app: ws,
          buffer: [],
          deadline: setTimeout(() => ws.close(4408, "worker did not dial back"), dialSeconds * 1000),
        };
        streams.set(streamId, stream);
        ws.on("message", (data, binary) =>
          stream.worker ? stream.worker.send(data, { binary }) : stream.buffer.push({ data, binary }),
        );
        ws.on("close", (code, reason) => mirror(stream.worker, code, reason));
        worker.socket.send(
          JSON.stringify({
            type: "stream.open",
            streamId,
            project: { path },
            encryption: "none",
          } satisfies ServerFrame),
        );
        return;
      }
      const machine = machineOf(req);
      if (!machine) return ws.close(4001, "token");
      if (url.pathname === "/v1/worker/connect") {
        workers.get(machine)?.socket.close(4009, "replaced");
        const worker: Worker = { socket: ws, projects: [] };
        workers.set(machine, worker);
        const ping = setInterval(() => ws.send(JSON.stringify({ type: "ping" })), heartbeatSeconds * 1000);
        ws.send(
          JSON.stringify({ type: "welcome", machineId: machine, heartbeatSeconds } satisfies ServerFrame),
        );
        ws.on("message", (data) => {
          const frame = JSON.parse(data.toString()) as WorkerFrame;
          workerFrames.push(frame);
          if (frame.type === "hello")
            Object.assign(worker, {
              facts: frame.facts,
              projects: frame.projects,
              protocolVersion: frame.protocolVersion,
            });
          if (frame.type === "projects") worker.projects = frame.projects;
          if (frame.type === "response") pending.get(frame.id)?.(frame);
          const failed = frame.type === "stream.error" ? streams.get(frame.streamId) : undefined;
          if (frame.type === "stream.error" && failed) {
            clearTimeout(failed.deadline);
            failed.app.close(4012, closeReason(frame.message));
          }
        });
        ws.on("close", () => {
          clearInterval(ping);
          if (workers.get(machine)?.socket === ws) workers.delete(machine);
        });
        return;
      }
      const streamId = url.pathname.match(/^\/v1\/worker\/streams\/([^/]+)$/)?.[1];
      const stream = streamId ? streams.get(streamId) : undefined;
      if (!stream) return ws.close(4004, "stream");
      clearTimeout(stream.deadline);
      stream.worker = ws;
      for (const { data, binary } of stream.buffer.splice(0)) ws.send(data, { binary });
      ws.on("message", (data, binary) => stream.app.send(data, { binary }));
      ws.on("close", (code, reason) => mirror(stream.app, code, reason));
    });
  });

  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;

  return {
    origin,
    workerFrames,
    /** A machine the user has approved, with its token. */
    addMachine(name = "test") {
      const id = `mach_${machines.size + 1}`;
      machines.set(id, { name });
      return { id, token: `token-${id}` };
    },
    /** The person clicks Approve on the website. */
    approveLogins() {
      for (const login of logins.values()) login.approved = true;
    },
    worker: (id: string) => workers.get(id),
    close() {
      for (const client of wss.clients) client.terminate();
      return new Promise<void>((resolve) => http.close(() => resolve()));
    },
  };
}
