import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { CLOSE } from "@lilac/core/remote-wire";
import { connectCore } from "../core";
import {
  addressedProject,
  createSiteBridge,
  type Flag,
  homeAddress,
  isHosted,
  type PageLocation,
  pageTitle,
  projectAddress,
  RELAY_ATTACHMENT_BYTES,
} from "./bridge";

const site: PageLocation = {
  origin: "https://lilac-research.com",
  pathname: "/app/",
  search: "?env=env_1&project=%2Fwork%2Fp",
};

/** An in-memory stand-in for `sessionStorage`. */
function memoryFlag(): Flag {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}

type Call = { method: string; route: string; body?: unknown; credentials?: string };

/** A fake site: answers each route with the next canned reply and records every call. */
function fakeSite(replies: Array<{ status?: number; body?: unknown }>) {
  const calls: Call[] = [];
  const fetch = (async (route: string, init: RequestInit) => {
    calls.push({
      method: init.method ?? "GET",
      route,
      body: init.body ? JSON.parse(init.body as string) : undefined,
      credentials: init.credentials,
    });
    const reply = replies.shift() ?? { status: 500 };
    return {
      ok: (reply.status ?? 200) < 400,
      status: reply.status ?? 200,
      text: async () => JSON.stringify(reply.body ?? null),
    };
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
}

test("hosted mode is ?env= only; /app on this static site has no ticket route", () => {
  const dev = { origin: "http://localhost:5173", pathname: "/", search: "" };
  assert.equal(isHosted(site), true);
  assert.equal(isHosted({ ...site, pathname: "/app", search: "" }), false);
  assert.equal(isHosted({ ...site, pathname: "/app/", search: "" }), false);
  assert.equal(isHosted({ ...dev, search: "?env=env_1&project=%2Fp" }), true);
  assert.equal(isHosted(dev), false);
  assert.equal(isHosted({ ...dev, search: "?core=4281" }), false);
  assert.equal(isHosted({ ...dev, pathname: "/application" }), false);
  // `pnpm dev:web` opened from a phone or a tunnel has another host but the same plain address.
  assert.equal(isHosted({ origin: "http://192.168.1.20:5173", pathname: "/", search: "" }), false);
  assert.equal(isHosted({ origin: "https://me.ngrok.app", pathname: "/", search: "" }), false);
  assert.equal(
    createSiteBridge(dev, fakeSite([]).fetch, () => {}, memoryFlag()),
    undefined,
  );
});

test("each connection asks the site for a ticket for the address's project, with the session cookie", async () => {
  const { calls, fetch } = fakeSite([
    { body: { streamId: "s1", url: "wss://relay/ticket-1", expiresIn: 60 } },
    { body: { streamId: "s2", url: "wss://relay/ticket-2", expiresIn: 60 } },
  ]);
  const bridge = createSiteBridge(site, fetch, () => {}, memoryFlag());
  assert.equal(await bridge?.streamUrl(), "wss://relay/ticket-1");
  assert.equal(await bridge?.streamUrl(), "wss://relay/ticket-2");
  assert.deepEqual(calls[0], {
    method: "POST",
    route: "/api/app/streams",
    body: { environmentId: "env_1", project: { path: "/work/p" } },
    credentials: "same-origin",
  });
  assert.equal(calls.length, 2);
});

test("a 401 sends the person to sign in and back, once", async () => {
  const visited: string[] = [];
  const bridge = createSiteBridge(
    site,
    fakeSite([{ status: 401 }, { status: 401 }, { status: 401 }]).fetch,
    (url) => visited.push(url),
    memoryFlag(),
  );
  await assert.rejects(() => bridge?.streamUrl() ?? Promise.reject(), /Signing in…/);
  assert.deepEqual(visited, [
    `/sign-in?redirect_url=${encodeURIComponent("/app/?env=env_1&project=%2Fwork%2Fp")}`,
  ]);
  // Back from sign-in and still refused: no second redirect, a message instead.
  assert.match((await bridge?.environments())?.error ?? "", /did not work/);
  assert.equal(visited.length, 1);
  // A reload may try once more.
  assert.match((await bridge?.environments())?.error ?? "", /Signing in…/);
  assert.equal(visited.length, 2);
});

test("a good answer re-arms the sign-in redirect", async () => {
  const visited: string[] = [];
  const bridge = createSiteBridge(
    site,
    fakeSite([{ status: 401 }, { body: [] }, { status: 401 }]).fetch,
    (url) => visited.push(url),
    memoryFlag(),
  );
  await bridge?.environments();
  await bridge?.environments();
  await bridge?.environments();
  assert.equal(visited.length, 2);
});

test("addresses: a project is ?env=&project= under the page's base, and home keeps ?env=", () => {
  assert.deepEqual(addressedProject(site), { environment: "env_1", path: "/work/p" });
  assert.equal(addressedProject({ ...site, search: "?env=env_1" }), undefined);
  assert.equal(addressedProject({ ...site, search: "" }), undefined);
  assert.equal(projectAddress(site, "env 2", "/a b"), "/app/?env=env%202&project=%2Fa%20b");
  assert.equal(homeAddress(site, "env_1"), "/app/?env=env_1");
  assert.equal(homeAddress(site), "/app/");
});

test("close leaves the open project for the home, on the same environment", async () => {
  const visited: string[] = [];
  const bridge = createSiteBridge(site, fakeSite([]).fetch, (url) => visited.push(url), memoryFlag());
  await bridge?.close();
  assert.deepEqual(visited, ["/app/?env=env_1"]);
});

test("a new project posts a name, or a git URL to clone, then opens by address", async () => {
  const visited: string[] = [];
  const home = { ...site, search: "?env=env_1" };
  const { calls, fetch } = fakeSite([
    { body: { project: { path: "/work/fiber" } } },
    { body: { project: { path: "/work/repo" } } },
  ]);
  const bridge = createSiteBridge(home, fetch, (url) => visited.push(url), memoryFlag());
  assert.deepEqual(await bridge?.createRemote("env_1", " fiber "), {});
  assert.deepEqual(await bridge?.createRemote("env_1", "https://github.com/me/repo.git"), {});
  assert.deepEqual(
    calls.map(({ method, route, body }) => ({ method, route, body })),
    [
      { method: "POST", route: "/api/app/environments/env_1/projects", body: { name: "fiber" } },
      {
        method: "POST",
        route: "/api/app/environments/env_1/projects",
        body: { gitUrl: "https://github.com/me/repo.git" },
      },
    ],
  );
  assert.deepEqual(visited, [
    "/app/?env=env_1&project=%2Fwork%2Ffiber",
    "/app/?env=env_1&project=%2Fwork%2Frepo",
  ]);
});

test("a 409 worker_too_old says to update the worker; any other failure keeps the site's message", async () => {
  const visited: string[] = [];
  const bridge = createSiteBridge(
    site,
    fakeSite([
      { status: 409, body: { error: "worker_too_old", message: "The worker must be updated" } },
      { status: 502, body: { message: "Clone failed: repository not found" } },
    ]).fetch,
    (url) => visited.push(url),
    memoryFlag(),
  );
  const old = await bridge?.createRemote("env_1", "https://github.com/me/repo.git");
  assert.match(old?.error ?? "", /lilac update/);
  assert.deepEqual(await bridge?.createRemote("env_1", "x"), { error: "Clone failed: repository not found" });
  assert.deepEqual(visited, []);
});

test("environments lists what the route returns; a failure is an error text", async () => {
  const environments = [{ id: "env_1", name: "lab", projects: [] }];
  const bridge = createSiteBridge(
    site,
    fakeSite([{ body: environments }, { status: 500 }]).fetch,
    () => {},
    memoryFlag(),
  );
  assert.deepEqual(await bridge?.environments(), { environments });
  assert.match((await bridge?.environments())?.error ?? "", /500/);
});

test("closing with environment offline shows a message until a ticket is minted", async () => {
  const ticket = { body: { streamId: "s", url: "wss://relay/t", expiresIn: 60 } };
  const bridge = createSiteBridge(site, fakeSite([ticket]).fetch, () => {}, memoryFlag());
  await assert.rejects(
    () => bridge?.streamUrl({ code: CLOSE.environmentOffline, reason: "" }) ?? Promise.reject(),
  );
  assert.match((await bridge?.coreError()) ?? "", /offline/);
  // The next try has no close to explain, so it dials again (the environment may be back).
  assert.equal(await bridge?.streamUrl(), "wss://relay/t");
  assert.equal(await bridge?.coreError(), undefined);
});

test("an expired ticket mints a new one at once, with a short message while it does", async () => {
  const { calls, fetch } = fakeSite([
    { body: { streamId: "s2", url: "wss://relay/ticket-2", expiresIn: 60 } },
    { body: { streamId: "s3", url: "wss://relay/ticket-3", expiresIn: 60 } },
  ]);
  const bridge = createSiteBridge(site, fetch, () => {}, memoryFlag());
  for (const code of [CLOSE.ticketInvalid, CLOSE.timeout]) {
    const dialing = bridge?.streamUrl({ code, reason: "" });
    assert.equal(await bridge?.coreError(), "Reconnecting…");
    assert.match((await dialing) ?? "", /^wss:\/\/relay\/ticket-/);
    assert.equal(await bridge?.coreError(), undefined);
  }
  assert.equal(calls.length, 2);
});

test("a ticket the site refuses shows why, and the next good ticket clears it", async () => {
  const ticket = { body: { streamId: "s", url: "wss://relay/t", expiresIn: 60 } };
  const bridge = createSiteBridge(site, fakeSite([{ status: 500 }, ticket]).fetch, () => {}, memoryFlag());
  await assert.rejects(() => bridge?.streamUrl() ?? Promise.reject());
  assert.match((await bridge?.coreError()) ?? "", /500/);
  await bridge?.streamUrl();
  assert.equal(await bridge?.coreError(), undefined);
});

test("a project still starting is retried quietly", async () => {
  const bridge = createSiteBridge(
    site,
    fakeSite([{ body: { streamId: "s", url: "wss://relay/t", expiresIn: 60 } }]).fetch,
    () => {},
    memoryFlag(),
  );
  const starting = "The project is still starting on this environment; try again in a moment.";
  assert.equal(await bridge?.streamUrl({ code: CLOSE.projectFailed, reason: starting }), "wss://relay/t");
  assert.equal(await bridge?.coreError(), undefined);
});

test("creating a project posts a name or a git URL, then opens it by address", async () => {
  const visited: string[] = [];
  const { calls, fetch } = fakeSite([
    { body: { project: { path: "/work/new" } } },
    { body: { project: { path: "/work/repo" } } },
  ]);
  const bridge = createSiteBridge(site, fetch, (url) => visited.push(url), memoryFlag());
  assert.deepEqual(await bridge?.createRemote("env_1", " new "), {});
  await bridge?.createRemote("env_1", "https://github.com/a/repo.git");
  assert.deepEqual(
    calls.map((call) => [call.route, call.body]),
    [
      ["/api/app/environments/env_1/projects", { name: "new" }],
      ["/api/app/environments/env_1/projects", { gitUrl: "https://github.com/a/repo.git" }],
    ],
  );
  assert.equal(visited[0], "/app/?env=env_1&project=%2Fwork%2Fnew");
});

// connectCore against a fake WebSocket: which address does it dial?
const realWebSocket = globalThis.WebSocket;
afterEach(() => {
  globalThis.WebSocket = realWebSocket;
});

class FakeSocket {
  static opened: FakeSocket[] = [];
  onopen?: () => void;
  onclose?: (event: { code: number; reason: string }) => void;
  constructor(readonly url: string) {
    FakeSocket.opened.push(this);
  }
  close() {}
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Start `connectCore` on the site bridge, with a fake socket and the next canned ticket replies. */
function connectOnSite(replies: Parameters<typeof fakeSite>[0]) {
  FakeSocket.opened = [];
  globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
  const bridge = createSiteBridge(site, fakeSite(replies).fetch, () => {}, memoryFlag());
  const stop = connectCore({
    local: "ws://127.0.0.1:4280",
    streamUrl: (lastClose) => bridge?.streamUrl(lastClose) ?? Promise.resolve(undefined),
    onCore: () => {},
  });
  return { bridge, stop, dialed: () => FakeSocket.opened.map((socket) => socket.url) };
}

test("core.ts dials the address the site returns, and a fresh one after a drop", async () => {
  const { stop, dialed } = connectOnSite([
    { body: { streamId: "s1", url: "wss://relay/ticket-1", expiresIn: 60 } },
    { body: { streamId: "s2", url: "wss://relay/ticket-2", expiresIn: 60 } },
  ]);
  await sleep(10);
  assert.deepEqual(dialed(), ["wss://relay/ticket-1"]);
  FakeSocket.opened[0].onopen?.();
  FakeSocket.opened[0].onclose?.({ code: 1006, reason: "" });
  await sleep(1100);
  assert.deepEqual(dialed(), ["wss://relay/ticket-1", "wss://relay/ticket-2"]);
  stop();
});

test("core.ts shows the offline message on 4011 and does not fall back to the local core", async () => {
  const { bridge, stop, dialed } = connectOnSite([
    { body: { streamId: "s1", url: "wss://relay/ticket-1", expiresIn: 60 } },
  ]);
  await sleep(10);
  FakeSocket.opened[0].onclose?.({ code: CLOSE.environmentOffline, reason: "" });
  await sleep(1100);
  assert.match((await bridge?.coreError()) ?? "", /offline/);
  assert.deepEqual(dialed(), ["wss://relay/ticket-1"]);
  stop();
});

test("without a bridge, core.ts dials the local core", async () => {
  FakeSocket.opened = [];
  globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
  const stop = connectCore({ local: "ws://127.0.0.1:4280", onCore: () => {} });
  await sleep(10);
  assert.deepEqual(
    FakeSocket.opened.map((socket) => socket.url),
    ["ws://127.0.0.1:4280"],
  );
  stop();
});

test("the tab title names the open project, or just the app on the home page", () => {
  assert.equal(pageTitle(site), "p · Blackboard");
  assert.equal(
    pageTitle({ ...site, search: "?env=env_1&project=%2Fwork%2Ffiber-traps%2F" }),
    "fiber-traps · Blackboard",
  );
  assert.equal(
    pageTitle({ ...site, search: "?env=env_1&project=C%3A%5Cwork%5Cmnist" }),
    "mnist · Blackboard",
  );
  assert.equal(pageTitle({ ...site, search: "?env=env_1" }), "Blackboard");
  assert.equal(pageTitle({ ...site, search: "" }), "Blackboard");
});

test("an upload fits one relay frame once base64 grows it by a third", () => {
  const relayFrameBytes = 32 * 1024 * 1024;
  assert.ok(Math.ceil((RELAY_ATTACHMENT_BYTES * 4) / 3) < relayFrameBytes);
});
