// Proves the tarball works as the site will serve it: pack it, unpack it under /app/ behind the site's CSP,
// open it in headless Chromium, and check that every request stays under /app/, nothing 404s, nothing
// violates the CSP, and the page runs in hosted mode (no fallback to a local core). It also walks the hosted
// home against a mocked /api/app: environments, offline, create and clone errors, open, and Back. Last, it
// opens a project on a real core behind a stand-in relay, to check the tab title and a browser file upload.
// Needs a Chromium: `pnpm exec playwright-core install chromium`.
// Usage: pnpm smoke [screenshot-prefix]   (saves <prefix>home.png, <prefix>offline.png, ... when given)

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { serveSite } from "./serve-site.mjs";
import { SITE_CSP } from "./site-csp.mjs";

// The core's own WebSocket library, to play the relay's far end (the web package does not depend on it).
const { WebSocket } = createRequire(path.resolve("../core/package.json"))("ws");

// The core run at the end is the built one (`pnpm build`), so fail early and clearly without it.
assert.ok(existsSync(path.resolve("../core/dist/main.js")), "core/dist is missing: run pnpm build first");

const scratch = mkdtempSync(path.join(tmpdir(), "web-app-smoke-"));
execFileSync("node", ["scripts/tarball.mjs", scratch], { stdio: "inherit" });
const site = path.join(scratch, "site");
mkdirSync(site);
const sidecar = readdirSync(scratch).find((name) => name.endsWith(".json"));
const { file } = JSON.parse(readFileSync(path.join(scratch, sidecar ?? ""), "utf8"));
execFileSync("tar", ["-xzf", path.join(scratch, file), "-C", site]);

// The site's own routes (not in the bundle), as the control plane behind them would answer: two environments
// (one online with three projects, one offline), project creation, and a relay ticket.
const RELAY = "wss://api.lilac-research.com/v1/streams/connect?ticket=smoke";
const facts = {
  hostname: "lab",
  os: "linux",
  arch: "x64",
  cpus: 32,
  memoryBytes: 128 * 2 ** 30,
  gpus: [{ name: "A100" }],
  scheduler: null,
  lilacVersion: "0.1.0",
  sandbox: "available",
};
const environment = (fields) => ({
  kind: "machine",
  lastSeenAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
  protocolVersion: null,
  facts,
  runningAgents: 0,
  ...fields,
});
const project = (name, runningAgents = 0) => ({ path: `/work/${name}`, name, open: false, runningAgents });
const ENVIRONMENTS = [
  environment({
    id: "env-lab",
    name: "lab-server",
    online: true,
    runningAgents: 2,
    projects: [project("fiber-traps", 2), project("mnist"), project("graph-notes")],
  }),
  environment({
    id: "env-mac",
    name: "grace-mbp",
    online: false,
    facts: { ...facts, os: "darwin", gpus: [] },
    projects: [project("reading-group")],
  }),
];

/** The reply for a site route, or `undefined` when it is not one of ours. */
function answer(request, body) {
  const { method, url } = request;
  if (method === "GET" && url === "/api/app/environments") return [200, ENVIRONMENTS];
  if (method === "POST" && url === "/api/app/streams") return [200, { url: RELAY, expiresInSeconds: 60 }];
  if (method === "POST" && url === "/api/app/environments/env-lab/projects") {
    const { name, gitUrl } = JSON.parse(body);
    if (gitUrl?.includes("old"))
      return [409, { error: "worker_too_old", message: "The worker must be updated" }];
    return [200, { project: { path: `/work/${name ?? "cloned"}` } }];
  }
}

const { origin, close } = await serveSite(site, {
  csp: SITE_CSP,
  api: (request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const [status, reply] = answer(request, body) ?? [404, { message: "no such route" }];
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(reply));
    });
    return true;
  },
});

const browser = await chromium.launch();
const failures = [];
const sockets = [];

/** A relay whose environment is offline (close code 4011): the default far end of a ticket. */
const offlineRelay = (socket) => socket.close({ code: 4011, reason: "environment offline" });

/**
 * A page with the smoke's watchers: every socket, stray request, bad response and console error is recorded.
 * `relay` plays the far end of the ticket's address.
 */
async function watchedPage(relay = offlineRelay) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("websocket", (socket) => sockets.push(socket.url()));
  // The real relay is never reached from here.
  await page.routeWebSocket(RELAY, (socket) => {
    sockets.push(RELAY);
    relay(socket);
  });
  page.on("pageerror", (error) => failures.push(`page error: ${error.message}`));
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    const ours =
      request.url().startsWith(origin) && (pathname.startsWith("/app/") || pathname.startsWith("/api/app/"));
    if (!ours && /^https?:/.test(request.url())) failures.push(`request outside /app/: ${request.url()}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400 && !response.url().includes("/api/app/"))
      failures.push(`${response.status()} for ${response.url()}`);
  });
  page.on("console", (message) => {
    // The mocked site answers some /api/app calls with an error on purpose; the browser logs those too.
    if (message.type() === "error" && !message.location().url.includes("/api/app/"))
      failures.push(`console: ${message.text()}`);
  });
  return page;
}

const shot = (page, name) =>
  screenshotPrefix ? page.screenshot({ path: `${screenshotPrefix}${name}.png` }) : undefined;

/** Dismiss the workspace's first-run prompts (theme choice, welcome guide) so the app itself shows. */
async function dismissPrompts(page) {
  await page.getByText("Dark", { exact: true }).click();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
}

const screenshotPrefix = process.argv[2];

try {
  // No project in the address: the hosted home lists the environments, and opens no socket at all.
  const page = await watchedPage();
  await page.goto(`${origin}/app/`);
  await page.getByRole("heading", { name: "lab-server" }).waitFor({ timeout: 15_000 });
  assert.equal(await page.locator(".site-project").count(), 3, "the online environment lists its 3 projects");
  assert.ok(await page.getByRole("button", { name: "grace-mbp" }).isVisible(), "the offline one is listed");
  assert.ok(await page.getByRole("button", { name: "New project" }).isEnabled());
  assert.deepEqual(sockets, [], "a bare /app/ must not open any socket (no local-core fallback)");
  await page.waitForTimeout(300);
  await shot(page, "home");

  // An offline environment says so, gives the start command, and cannot create or open.
  await page.getByRole("button", { name: "grace-mbp" }).click();
  await page.getByText("This environment is offline").waitFor();
  await page.getByText("lilac worker", { exact: true }).waitFor();
  assert.ok(await page.getByRole("button", { name: "New project" }).isDisabled());
  assert.equal(await page.locator("a.site-project").count(), 0, "offline projects are not links");
  await shot(page, "offline");

  // A clone on a worker that is too old explains what to do and stays in the dialog.
  await page.getByRole("button", { name: "lab-server" }).click();
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByLabel("Name or git URL").fill("https://github.com/me/old.git");
  await page.getByText("Clones this repository on lab-server.").waitFor();
  await page.getByRole("button", { name: "Clone" }).click();
  await page.getByText(/lilac update/).waitFor();
  await shot(page, "clone-error");

  // A name creates the project and opens it by address.
  await page.getByLabel("Name or git URL").fill("fiber");
  await page.getByRole("button", { name: "Create" }).click();
  await page.waitForURL(/\/app\/\?env=env-lab&project=%2Fwork%2Ffiber$/);

  // Inside the project, Back returns to the home on the same environment.
  await page
    .getByText(/environment is offline/)
    .first()
    .waitFor({ timeout: 15_000 });
  assert.ok(sockets.length > 0 && sockets.every((url) => url === RELAY), `unexpected sockets: ${sockets}`);
  await dismissPrompts(page);
  await shot(page, "project");
  // An empty project starts with the left sidebar closed; open it to reach Projects.
  await page.getByRole("button", { name: "Toggle left sidebar" }).first().click();
  await page.getByRole("button", { name: "Projects" }).first().click();
  await page.waitForURL(/\/app\/\?env=env-lab$/);
  await page.getByRole("heading", { name: "lab-server" }).waitFor();

  // A project card opens its project by address.
  await page.locator("a.site-project", { hasText: "mnist" }).click();
  await page.waitForURL(/\/app\/\?env=env-lab&project=%2Fwork%2Fmnist$/);
  await page.close();

  // A real core behind a stand-in relay: the tab names the project, and a file added in the browser (no
  // path, so its bytes upload through the socket) reaches the project's folder on the core's machine.
  const projectDir = mkdtempSync(path.join(tmpdir(), "web-app-project-"));
  execFileSync("git", ["init", "-q", projectDir]);
  const port = await new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
  const core = spawn("node", [path.resolve("../core/dist/main.js"), projectDir], {
    env: { ...process.env, LILAC_CORE_PORT: String(port) },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const relayed = [];
  try {
    await new Promise((resolve, reject) => {
      core.once("exit", () => reject(new Error("the core exited before it listened")));
      core.stdout.on("data", (chunk) => String(chunk).includes("listening") && resolve());
    });
    const working = await watchedPage((socket) => {
      const far = new WebSocket(`ws://127.0.0.1:${port}`);
      relayed.push(far);
      const early = [];
      far.on("open", () => {
        for (const message of early.splice(0)) far.send(message);
      });
      socket.onMessage((message) => (far.readyState === 1 ? far.send(message) : early.push(message)));
      far.on("message", (data) => socket.send(data.toString()));
      far.on("close", () => socket.close());
    });
    await working.goto(`${origin}/app/?env=env-lab&project=${encodeURIComponent(projectDir)}`);
    await dismissPrompts(working);
    assert.equal(await working.title(), `${path.basename(projectDir)} · Lilac`);
    await working.getByText("core connected").waitFor({ timeout: 15_000 });
    await working.getByLabel("Choose files").setInputFiles({
      name: "note.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("hello from the browser"),
    });
    await working.getByPlaceholder("Message the channel").fill("see the file");
    await working.keyboard.press("Enter");
    const stored = path.join(projectDir, ".lilac", "attachments");
    await working.waitForFunction(() => document.body.innerText.includes("see the file"));
    for (let tries = 0; !(existsSync(stored) && readdirSync(stored).length) && tries < 50; tries++)
      await working.waitForTimeout(100);
    const [name] = readdirSync(stored);
    assert.match(name, /note\.txt$/, "the uploaded file lands in the project");
    assert.equal(readFileSync(path.join(stored, name), "utf8"), "hello from the browser");
    await shot(working, "workspace");
    await working.close();
  } finally {
    for (const far of relayed) far.terminate();
    core.kill();
  }

  assert.deepEqual(failures, []);
  console.log("web app smoke ok");
} finally {
  await browser.close();
  await close();
}
