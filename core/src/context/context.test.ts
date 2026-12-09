import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Orchestrator } from "../orchestrator.js";
import { openProject } from "../project.js";
import { Trace } from "../trace.js";
import type { LinkedSource } from "./links/links.js";
import { type ContextProvider, estimateTokens } from "./provider.js";
import { builtinProviders } from "./providers.js";
import { ContextRegistry } from "./registry.js";

// A provider whose text the test can change between turns.
const fixed = (name: string, placement: ContextProvider["placement"], text: () => string | undefined) => ({
  name,
  placement,
  provide: async () => {
    const value = text();
    return value ? { text: value } : undefined;
  },
});

const contextEvents = (trace: Trace) =>
  trace.events.flatMap((event) => (event.kind === "context" ? [event] : []));

test("providers run in the configured order, and only those named", async () => {
  const trace = new Trace();
  const registry = new ContextRegistry(
    [
      fixed("a", "prompt", () => "alpha"),
      fixed("b", "prompt", () => "beta"),
      fixed("c", "prompt", () => "gamma"),
    ],
    { providers: ["c", "a"] },
    trace,
  );
  const injected = await registry.compose("echo", ["prompt"]);
  assert.deepEqual(
    injected.map((item) => item.provider),
    ["c", "a"],
  );
});

test("a per-agent setting replaces the default list and budget", async () => {
  const registry = new ContextRegistry(
    [fixed("a", "prompt", () => "alpha"), fixed("b", "prompt", () => "beta")],
    { providers: ["a", "b"], agents: { quiet: { providers: ["b"] } } },
    new Trace(),
  );
  assert.deepEqual(
    (await registry.compose("quiet", ["prompt"])).map((item) => item.provider),
    ["b"],
  );
  assert.deepEqual(
    (await registry.compose("loud", ["prompt"])).map((item) => item.provider),
    ["a", "b"],
  );
});

test("an unknown provider in lilac.toml stops the core with the known names", () => {
  assert.throws(
    () => new ContextRegistry([fixed("a", "prompt", () => "x")], { providers: ["typo"] }, new Trace()),
    /Unknown context provider "typo".*Known: a/,
  );
  assert.throws(
    () => new ContextRegistry([], { agents: { claude: { providers: ["typo"] } } }, new Trace()),
    /Unknown context provider "typo"/,
  );
});

test("an item over the budget is dropped whole and traced; a smaller later one still fits", async () => {
  const trace = new Trace();
  const big = "x".repeat(400); // 100 tokens
  const registry = new ContextRegistry(
    [fixed("big", "prompt", () => big), fixed("small", "prompt", () => "tiny")],
    { budget: 50 },
    trace,
  );
  const injected = await registry.compose("echo", ["prompt"]);
  assert.deepEqual(
    injected.map((item) => item.provider),
    ["small"],
  );
  const [dropped, kept] = contextEvents(trace);
  assert.equal(dropped?.status, "dropped");
  assert.equal(dropped?.status === "dropped" && dropped.tokens, 100);
  assert.match(dropped?.status === "dropped" ? dropped.reason : "", /needs 100 tokens, 50 left/);
  assert.equal(kept?.status, "injected");
  assert.equal(kept?.status === "injected" && kept.tokens, estimateTokens("tiny"));
});

test("a native item counts against the budget but is never dropped", async () => {
  const trace = new Trace();
  const registry = new ContextRegistry(
    [fixed("skills", "native", () => "y".repeat(400)), fixed("map", "prompt", () => "z".repeat(40))],
    { budget: 50 },
    trace,
  );
  const session = await registry.compose("echo", ["native"]);
  assert.equal(session.length, 1);
  assert.equal(contextEvents(trace)[0]?.status, "injected");
});

test("an unchanged prompt item is not sent again, and a failed session sends it afresh", async () => {
  const trace = new Trace();
  let text = "v1";
  const registry = new ContextRegistry([fixed("map", "prompt", () => text)], {}, trace);
  assert.equal((await registry.compose("echo", ["prompt"])).length, 1);
  assert.equal((await registry.compose("echo", ["prompt"])).length, 0);
  text = "v2";
  assert.equal((await registry.compose("echo", ["prompt"])).length, 1);
  registry.forget("echo");
  assert.equal((await registry.compose("echo", ["prompt"])).length, 1);
  assert.equal(contextEvents(trace).length, 3);
});

test("placements are separate injection points", async () => {
  const registry = new ContextRegistry(
    [fixed("g", "system", () => "rules"), fixed("m", "prompt", () => "map")],
    {},
    new Trace(),
  );
  assert.deepEqual(
    (await registry.compose("echo", ["system", "native"])).map((item) => item.provider),
    ["g"],
  );
  assert.deepEqual(
    (await registry.compose("echo", ["prompt"])).map((item) => item.provider),
    ["m"],
  );
});

test("a provider that throws is traced and skipped, not fatal", async () => {
  const trace = new Trace();
  const broken: ContextProvider = {
    name: "broken",
    placement: "prompt",
    provide: async () => {
      throw new Error("no map");
    },
  };
  const registry = new ContextRegistry([broken, fixed("ok", "prompt", () => "fine")], {}, trace);
  assert.deepEqual(
    (await registry.compose("echo", ["prompt"])).map((item) => item.provider),
    ["ok"],
  );
  const [failed] = contextEvents(trace);
  assert.equal(failed?.status, "error");
  assert.match(failed?.status === "error" ? failed.reason : "", /no map/);
});

test("the built-in providers port the map, guidance, and skills", async () => {
  const providers = builtinProviders({
    readRules: async () => "# Channel rules",
    guidance: "Use the lilac tools.",
    readMap: async () => "# Project map",
    loadSkills: async () => [
      { name: "sympy", description: "Symbolic math.", source: "local", scope: "project" },
      { name: "broken", description: "", source: "local", scope: "project", error: "no SKILL.md" },
    ],
    mapFile: "/tmp/proj/.lilac/map.md",
    readSummary: async () => "",
    readLinks: async () => [],
  });
  assert.deepEqual(
    providers.map((provider) => [provider.name, provider.placement]),
    [
      ["rules", "system"],
      ["guidance", "system"],
      ["skills", "native"],
      ["map", "prompt"],
      ["summary", "prompt"],
      ["links", "prompt"],
    ],
  );
  const [rules, guidance, skills, map] = await Promise.all(
    providers.map((provider) => provider.provide("echo", Number.POSITIVE_INFINITY)),
  );
  assert.equal(rules?.text, "# Channel rules");
  assert.equal(guidance?.text, "Use the lilac tools.");
  assert.equal(skills?.text, "sympy: Symbolic math.");
  assert.deepEqual(skills?.meta, { names: ["sympy"] });
  assert.equal(map?.uri, "file:///tmp/proj/.lilac/map.md");
});

test("every injection to a real agent turn is traced with its size and hash", {
  timeout: 20_000,
}, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-context-"));
  const log = path.join(dir, "echo-prompt.json");
  await writeFile(path.join(dir, "lilac.toml"), '[context]\nproviders = ["rules", "map"]\nbudget = 100\n');
  const project = await openProject(dir);
  const trace = new Trace();
  const orchestrator = new Orchestrator(project, trace, undefined, {
    providers: [fixed("rules", "system", () => "Be brief."), fixed("map", "prompt", () => "# Map")],
  });
  process.env.LILAC_ECHO_LOG = log;
  try {
    await orchestrator.route("hello");
    await orchestrator.route("again");
    const events = contextEvents(trace);
    // Rules at session start, the map on the first turn only (unchanged on the second).
    assert.deepEqual(
      events.map((event) => [event.provider, event.placement, event.status]),
      [
        ["rules", "system", "injected"],
        ["map", "prompt", "injected"],
      ],
    );
    assert.ok(events.every((event) => event.status !== "injected" || event.hash.length === 12));
    // The second turn's prompt carries no map resource.
    assert.equal(JSON.parse(await readFile(log, "utf8")).length, 1);
  } finally {
    delete process.env.LILAC_ECHO_LOG;
    await orchestrator.close();
    project.close();
    await rm(dir, { recursive: true, force: true });
  }
});

/** The summary and links providers over canned sources. */
function summaryAndLinks(summary: string, linked: LinkedSource[] = []) {
  const providers = builtinProviders({
    readRules: async () => undefined,
    guidance: "",
    readMap: async () => "",
    loadSkills: async () => [],
    mapFile: "/tmp/proj/.lilac/map.md",
    readSummary: async () => summary,
    readLinks: async () => linked,
  });
  return {
    summary: providers.find((provider) => provider.name === "summary") as ContextProvider,
    links: providers.find((provider) => provider.name === "links") as ContextProvider,
  };
}

test("the summary provider carries the text with guidance to use the tool", async () => {
  const { summary } = summaryAndLinks("Damping sets the decay.");
  const item = await summary.provide("echo", Number.POSITIVE_INFINITY);
  assert.match(item?.text ?? "", /update_summary/);
  assert.match(item?.text ?? "", /Damping sets the decay/);
});

test("an empty summary still gets the guidance", async () => {
  const item = await summaryAndLinks("").summary.provide("echo", 1000);
  assert.match(item?.text ?? "", /It is empty/);
});

test("the links provider lists each cached source with its file, and stays quiet with none", async () => {
  assert.equal(await summaryAndLinks("", []).links.provide("echo", 1000), undefined);
  const { links } = summaryAndLinks("", [
    {
      title: "Agrawal",
      url: "https://example.org/a",
      summary: "Nonlinear fiber optics.",
      file: ".lilac/sources/a.md",
    },
  ]);
  const item = await links.provide("echo", 1000);
  assert.match(
    item?.text ?? "",
    /- Agrawal \(https:\/\/example\.org\/a\): Nonlinear fiber optics\. -> \.lilac\/sources\/a\.md/,
  );
});

test("the links list shortens itself to the budget and counts what it left out", async () => {
  const many = Array.from({ length: 50 }, (_, n) => ({
    title: `Page ${n}`,
    url: `https://example.org/${n}`,
    summary: "A summary of this page.",
    file: `.lilac/sources/p${n}.md`,
  }));
  const item = await summaryAndLinks("", many).links.provide("echo", 120);
  assert.ok(estimateTokens(item?.text ?? "") <= 120);
  assert.match(item?.text ?? "", /Page 0 /);
  assert.match(item?.text ?? "", /…and \d+ more under the library graph/);
});
