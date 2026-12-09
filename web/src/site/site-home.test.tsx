import assert from "node:assert/strict";
import { test } from "node:test";
import { PROTOCOL_VERSION } from "@lilac/core/protocol";
import type { Environment } from "@lilac/core/remote-wire";
import { renderToStaticMarkup } from "react-dom/server";
import type { PageLocation } from "./bridge";
import { kindLabel, lastSeenText, newProjectHint, pickEnvironment } from "./environment-view";
import { type Load, SiteHomeView } from "./SiteHome";

const location: PageLocation = { origin: "https://lilac-research.com", pathname: "/app/", search: "" };
const now = Date.parse("2026-12-02T12:00:00Z");

const facts = {
  hostname: "lab",
  os: "linux",
  arch: "x64",
  cpus: 32,
  memoryBytes: 128 * 2 ** 30,
  gpus: [{ name: "A100" }],
  scheduler: null,
  lilacVersion: "0.1.0",
  sandbox: "available" as const,
};

const lab: Environment = {
  id: "env_lab",
  name: "lab-server",
  kind: "machine",
  online: true,
  lastSeenAt: "2026-12-02T11:59:00Z",
  protocolVersion: PROTOCOL_VERSION,
  facts,
  runningAgents: 2,
  projects: [
    { path: "/work/fiber-traps", name: "fiber-traps", open: true, runningAgents: 2 },
    { path: "/work/mnist", name: "mnist", open: false, runningAgents: 0 },
    { path: "/work/a&b", name: "a&b", open: false, runningAgents: 0 },
  ],
};

const laptop: Environment = {
  ...lab,
  id: "env_laptop",
  name: "grace-mbp",
  online: false,
  lastSeenAt: "2026-12-02T09:00:00Z",
  facts: { ...facts, os: "darwin" },
  runningAgents: 0,
};

const bridge = { createRemote: async () => ({}) };

function render(load: Load, selected?: string) {
  return renderToStaticMarkup(
    <SiteHomeView
      bridge={bridge}
      load={load}
      selected={selected}
      onSelect={() => {}}
      onRetry={() => {}}
      location={location}
      now={now}
    />,
  );
}

test("loading shows placeholders and no environment or error text", () => {
  const html = render({ status: "loading" });
  assert.match(html, /aria-busy="true"/);
  assert.equal(html.includes("No environments"), false);
  assert.equal(html.includes("Could not load"), false);
});

test("an error says what failed and offers a retry", () => {
  const html = render({ status: "error", message: "The site answered 500" });
  assert.match(html, /Could not load your environments/);
  assert.match(html, /The site answered 500/);
  assert.match(html, />Try again</);
});

test("no environments explains how to add one", () => {
  const html = render({ status: "ready", environments: [] });
  assert.match(html, /No environments yet/);
  assert.match(html, /lilac login/);
  assert.match(html, /lilac worker/);
});

test("an online environment lists its projects as links that open by address, with a New project action", () => {
  const html = render({ status: "ready", environments: [lab, laptop] });
  assert.match(html, /<h1>lab-server<\/h1>/);
  assert.match(html, />Online</);
  assert.match(html, />32 CPUs</);
  assert.match(html, />1 GPU</);
  assert.match(html, />2 working</);
  assert.match(html, /href="\/app\/\?env=env_lab&amp;project=%2Fwork%2Ffiber-traps"/);
  assert.match(html, /href="\/app\/\?env=env_lab&amp;project=%2Fwork%2Fa%26b"/);
  assert.equal(html.match(/class="site-project"/g)?.length, 3);
  assert.match(html, /<button type="button" class="site-primary">New project<\/button>/);
  assert.equal(html.includes("is offline"), false);
});

test("the sidebar lists every environment with its kind and a status dot", () => {
  const html = render({ status: "ready", environments: [lab, laptop] });
  assert.match(html, /server · online/);
  assert.match(html, /laptop · seen 3 hours ago/);
  assert.equal(html.match(/class="site-dot online"/g)?.length, 1);
  assert.match(html, /aria-label="offline"/);
  assert.equal(html.match(/aria-current="true"/g)?.length, 1);
});

test("an offline environment says so, gives the start command, and disables New project and Open", () => {
  const html = render({ status: "ready", environments: [lab, laptop] }, "env_laptop");
  assert.match(html, /This environment is offline/);
  assert.match(html, /<code class="site-command">lilac worker<\/code>/);
  assert.match(html, /class="site-primary" disabled=""/);
  assert.equal(html.includes("<a "), false);
  assert.equal(html.match(/aria-disabled="true"/g)?.length, 3);
  assert.equal(html.includes("Open →"), false);
});

test("an online environment with no projects invites creating one", () => {
  const html = render({ status: "ready", environments: [{ ...lab, projects: [], runningAgents: 0 }] });
  assert.match(html, /No projects on lab-server yet/);
});

test("an outdated worker is flagged", () => {
  const html = render({ status: "ready", environments: [{ ...lab, protocolVersion: PROTOCOL_VERSION + 1 }] });
  assert.match(html, /needs lilac update/);
});

test("the pane falls back to the first online environment when none is chosen", () => {
  assert.equal(pickEnvironment([laptop, lab])?.id, "env_lab");
  assert.equal(pickEnvironment([laptop, lab], "env_laptop")?.id, "env_laptop");
  assert.equal(pickEnvironment([laptop], "gone")?.id, "env_laptop");
  assert.equal(pickEnvironment([]), undefined);
});

test("kinds read as laptop, server, cluster or cloud", () => {
  assert.equal(kindLabel(laptop), "laptop");
  assert.equal(kindLabel(lab), "server");
  assert.equal(kindLabel({ kind: "machine", facts: null }), "machine");
  assert.equal(kindLabel({ kind: "cloud", facts: null }), "cloud");
});

test("last seen and the new-project hint read in plain words", () => {
  assert.equal(lastSeenText({ lastSeenAt: null }, now), "never connected");
  assert.equal(lastSeenText(laptop, now), "seen 3 hours ago");
  assert.match(newProjectHint("", "lab", false), /Name a new project/);
  assert.equal(newProjectHint(" fiber ", "lab", false), "Creates a project named fiber on lab.");
  assert.equal(newProjectHint("https://github.com/me/r.git", "lab", true), "Clones this repository on lab.");
});
