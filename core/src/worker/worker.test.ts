import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import WebSocket from "ws";
import { readSyncState } from "../channel/sync.js";
import { controlPlane } from "../remote/api.js";
import { serveRemoteCore } from "../remote/bridge.js";
import { startFakeRelay } from "../remote/fake-relay.test-helper.js";
import { nodeFetch } from "../remote/net.js";
import { CLOSE, isCoreStarting, type WorkerFacts } from "../remote/wire.js";
import { connectCore } from "../rpc-client.js";
import { openProjectCores } from "./cores.js";
import { fakeCoreSpawn } from "./fake-core.test-helper.js";
import { openWorkerProjects } from "./projects.js";
import { runWorker } from "./worker.js";

const FACTS: WorkerFacts = {
  hostname: "lab-box",
  os: "linux",
  arch: "x64",
  cpus: 8,
  memoryBytes: 2 ** 34,
  gpus: [],
  scheduler: null,
  lilacVersion: "test",
  sandbox: "unavailable",
};

async function until<T>(read: () => T | undefined | Promise<T | undefined>, ms = 15_000): Promise<T> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("timed out");
}

/** Open a relayed stream the way the app does, and wait for it to connect. */
async function openAppStream(api: ReturnType<typeof controlPlane>, id: string, project: string) {
  const { url } = await api.openStream(id, project);
  const socket = new WebSocket(url);
  const closed = new Promise<{ code: number; reason: string }>((resolve) =>
    socket.on("close", (code, reason) => resolve({ code, reason: reason.toString() })),
  );
  const messages: unknown[] = [];
  socket.on("message", (data) => messages.push(JSON.parse(data.toString())));
  await new Promise((resolve) => socket.once("open", resolve));
  return { socket, closed, messages };
}

test("an app reaches a project's core through the relay, and revoking stops the worker", async () => {
  const relay = await startFakeRelay({ heartbeatSeconds: 1 });
  const machine = relay.addMachine("lab-box");
  const app = relay.addMachine("my-mac");
  const [config, root] = await Promise.all([
    mkdtemp(path.join(tmpdir(), "lilac-worker-")),
    mkdtemp(path.join(tmpdir(), "lilac-worker-root-")),
  ]);
  const projects = openWorkerProjects(config, root);
  const project = await projects.create("Demo");
  const control = new AbortController();
  const stopped = runWorker({
    server: relay.origin,
    token: machine.token,
    projects,
    cores: openProjectCores({ spawn: fakeCoreSpawn, startTimeoutMs: 20_000 }),
    facts: async () => FACTS,
    signal: control.signal,
    backoff: { firstMs: 50, maxMs: 200, healthyMs: 60_000 },
  });
  const api = controlPlane({ server: relay.origin, token: app.token, fetch: nodeFetch });
  try {
    // The worker says hello with its facts and the project it holds.
    const [environment] = await until(async () => {
      const list = await api.environments();
      return list[0]?.facts ? list : undefined;
    });
    assert.equal(environment.facts?.hostname, "lab-box");
    assert.deepEqual(
      environment.projects.map((entry) => [entry.path, entry.open]),
      [[project, false]],
    );

    // The app's messages reach the core unchanged, and so do the core's pushes and replies.
    const stream = await openAppStream(api, machine.id, project);
    stream.socket.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "health" }));
    const reply = await until(() => stream.messages.find((m) => (m as { id?: number }).id === 1));
    assert.equal((reply as { result: { project: string } }).result.project, project);
    assert.ok(stream.messages.some((m) => (m as { method?: string }).method === "hello"));
    // The worker reports the project as open once its core runs.
    await until(() => relay.worker(machine.id)?.projects.find((entry) => entry.open));
    // The app closing the stream closes the worker's side too, with the same code.
    stream.socket.close(1000);
    assert.equal((await stream.closed).code, 1000);

    // `lilac connect` gives the same core a loopback address, for the browser UI and `lilac chat`.
    const bridge = await serveRemoteCore({ api, environment: machine.id, project });
    const client = await connectCore(bridge.url);
    assert.equal((await client.call("health")).project, project);
    client.close();
    await bridge.close();

    // A path the worker does not hold is refused, and the app hears why.
    const refused = await openAppStream(api, machine.id, "/etc");
    const closed = await refused.closed;
    assert.equal(closed.code, 4012);
    assert.match(closed.reason, /not a project this worker holds/);

    // Creating a project on the environment goes to the worker.
    const created = await api.createProject(machine.id, { name: "Second" });
    assert.equal(created.project.path, path.join(root, "second"));

    // Revoking the machine closes the control socket with 4003; the worker stops and says to sign in.
    await api.revokeMachine(machine.id);
    assert.match((await stopped) ?? "", /lilac login/);
  } finally {
    control.abort();
    await stopped;
    await relay.close();
  }
});

test("the worker reconnects after the connection drops", async () => {
  const relay = await startFakeRelay({ heartbeatSeconds: 1 });
  const machine = relay.addMachine("lab-box");
  const config = await mkdtemp(path.join(tmpdir(), "lilac-worker-"));
  const control = new AbortController();
  const stopped = runWorker({
    server: relay.origin,
    token: machine.token,
    projects: openWorkerProjects(config, path.join(config, "projects")),
    cores: openProjectCores({ spawn: fakeCoreSpawn }),
    facts: async () => FACTS,
    signal: control.signal,
    backoff: { firstMs: 50, maxMs: 200, healthyMs: 60_000 },
  });
  try {
    const first = await until(() => relay.worker(machine.id)?.socket);
    first.terminate();
    const second = await until(() => {
      const socket = relay.worker(machine.id)?.socket;
      return socket && socket !== first ? socket : undefined;
    });
    assert.ok(second);
    // It answers the server's pings.
    await until(() => relay.workerFrames.find((frame) => frame.type === "pong"), 3000);
  } finally {
    control.abort();
    assert.equal(await stopped, undefined);
    await relay.close();
  }
});

test("stopping the worker tells open apps the environment went offline", async () => {
  const relay = await startFakeRelay({ heartbeatSeconds: 1 });
  const machine = relay.addMachine("lab-box");
  const app = relay.addMachine("my-mac");
  const config = await mkdtemp(path.join(tmpdir(), "lilac-worker-"));
  const projects = openWorkerProjects(config, path.join(config, "projects"));
  const project = await projects.create("Demo");
  const control = new AbortController();
  const stopped = runWorker({
    server: relay.origin,
    token: machine.token,
    projects,
    cores: openProjectCores({ spawn: fakeCoreSpawn, startTimeoutMs: 20_000 }),
    facts: async () => FACTS,
    signal: control.signal,
    backoff: { firstMs: 50, maxMs: 200, healthyMs: 60_000 },
  });
  try {
    const api = controlPlane({ server: relay.origin, token: app.token, fetch: nodeFetch });
    await until(() => relay.worker(machine.id)?.socket);
    const stream = await openAppStream(api, machine.id, project);
    await until(() => stream.messages.length > 0);
    control.abort();
    assert.equal((await stream.closed).code, CLOSE.environmentOffline);
  } finally {
    control.abort();
    await stopped;
    await relay.close();
  }
});

test("a core still starting fails the stream as retryable, and the next stream reaches it", async () => {
  const relay = await startFakeRelay({ heartbeatSeconds: 1 });
  const machine = relay.addMachine("lab-box");
  const app = relay.addMachine("my-mac");
  const config = await mkdtemp(path.join(tmpdir(), "lilac-worker-"));
  const projects = openWorkerProjects(config, path.join(config, "projects"));
  const project = await projects.create("slow");
  const control = new AbortController();
  const stopped = runWorker({
    server: relay.origin,
    token: machine.token,
    projects,
    cores: openProjectCores({ spawn: fakeCoreSpawn, startTimeoutMs: 20_000 }),
    facts: async () => FACTS,
    signal: control.signal,
    backoff: { firstMs: 50, maxMs: 200, healthyMs: 60_000 },
    coreWaitMs: 300,
  });
  try {
    const api = controlPlane({ server: relay.origin, token: app.token, fetch: nodeFetch });
    await until(() => relay.worker(machine.id)?.socket);
    // The worker dials the relay only once the core answers, so this stream fails instead of attaching.
    const first = await openAppStream(api, machine.id, project);
    const closed = await first.closed;
    assert.ok(isCoreStarting(closed.code, closed.reason), `${closed.code} ${closed.reason}`);
    assert.deepEqual(first.messages, []);
    const reply = await until(async () => {
      const stream = await openAppStream(api, machine.id, project);
      const greeting = await Promise.race([
        until(() => stream.messages[0], 2000).catch(() => undefined),
        stream.closed.then(() => undefined),
      ]);
      stream.socket.close();
      return greeting;
    });
    assert.equal((reply as { method?: string }).method, "hello");
  } finally {
    control.abort();
    await stopped;
    await relay.close();
  }
});

test("joining a synced project clones it, follows the platform project, and keeps its core running", async () => {
  const relay = await startFakeRelay({ heartbeatSeconds: 1 });
  const machine = relay.addMachine("cluster");
  const app = relay.addMachine("my-mac");
  const [config, root] = await Promise.all([
    mkdtemp(path.join(tmpdir(), "lilac-worker-")),
    mkdtemp(path.join(tmpdir(), "lilac-worker-root-")),
  ]);
  const held = openWorkerProjects(config, root);
  // A clone needs a real git remote; the test makes a project folder instead.
  const clones: string[] = [];
  const projects = {
    ...held,
    clone: async (gitUrl: string, name?: string) => {
      clones.push(gitUrl);
      return held.create(name ?? "joined");
    },
  };
  const syncEnv = { LILAC_SERVER: relay.origin, LILAC_TOKEN_FILE: "/run/lilac/token" };
  const start = () => {
    const control = new AbortController();
    const stopped = runWorker({
      server: relay.origin,
      token: machine.token,
      projects,
      cores: openProjectCores({ spawn: fakeCoreSpawn, startTimeoutMs: 20_000 }),
      facts: async () => FACTS,
      syncEnv,
      signal: control.signal,
      backoff: { firstMs: 50, maxMs: 200, healthyMs: 60_000 },
    });
    return { control, stopped };
  };
  let worker = start();
  const api = controlPlane({ server: relay.origin, token: app.token, fetch: nodeFetch });
  try {
    await until(async () => (await api.environments())[0]?.facts);

    // A join without a git remote is refused by the platform.
    await assert.rejects(api.createProject(machine.id, { name: "Demo", projectId: "proj_9" }), /git remote/);

    const { project } = await api.createProject(machine.id, {
      name: "Demo",
      gitUrl: "https://example.com/lab/demo.git",
      projectId: "proj_9",
    });
    assert.deepEqual(clones, ["https://example.com/lab/demo.git"]);
    const state = await readSyncState(project.path);
    assert.equal(state?.project, "proj_9");
    assert.equal(state?.server, relay.origin);
    assert.equal(state?.seq, 0);

    // Its core runs with no app attached, and got the credential to sync with.
    await until(() => relay.worker(machine.id)?.projects.find((entry) => entry.open));
    const stream = await openAppStream(api, machine.id, project.path);
    stream.socket.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "health" }));
    const reply = await until(() => stream.messages.find((m) => (m as { id?: number }).id === 1));
    assert.equal((reply as { result: { tokenFile: string } }).result.tokenFile, "/run/lilac/token");
    stream.socket.close(1000);

    // Joining again finds the same clone: the project never becomes two machines.
    const again = await api.createProject(machine.id, {
      name: "Demo",
      gitUrl: "https://example.com/lab/demo.git",
      projectId: "proj_9",
    });
    assert.equal(again.project.path, project.path);
    assert.equal(clones.length, 1);

    // A restarted worker brings the joined project's core back up by itself.
    worker.control.abort();
    await worker.stopped;
    worker = start();
    await until(() => relay.worker(machine.id)?.projects.find((entry) => entry.open));

    // A project that is not synced gets no credential.
    const plain = await held.create("Plain");
    const other = await openAppStream(api, machine.id, plain);
    other.socket.send(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "health" }));
    const health = await until(() => other.messages.find((m) => (m as { id?: number }).id === 2));
    assert.equal((health as { result: { tokenFile?: string } }).result.tokenFile, undefined);
    other.socket.close(1000);
  } finally {
    worker.control.abort();
    await worker.stopped;
    await relay.close();
  }
});
