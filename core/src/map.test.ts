import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { promptWithContext } from "./agents/session.js";
import { builtinProviders } from "./context/providers.js";
import { MAP_FILE, openMap } from "./map.js";
import { Orchestrator } from "./orchestrator.js";
import { openProject } from "./project.js";
import { openResearch } from "./research/tree.js";
import { Trace } from "./trace.js";

const exec = promisify(execFile);

test("a changed note shows up in the map the agent is sent", { timeout: 20_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-map-"));
  const log = path.join(dir, "echo-prompt.json");
  await writeFile(path.join(dir, "note.md"), "Alpha curve.\n");
  const project = await openProject(dir);
  const research = await openResearch(dir);
  const map = openMap(project, research);
  const orchestrator = new Orchestrator(project, new Trace(), undefined, {
    providers: builtinProviders({
      readRules: async () => undefined,
      guidance: "Use the lilac tools.",
      readMap: () => map.sync(),
      loadSkills: async () => [],
      mapFile: path.join(dir, MAP_FILE),
      readSummary: async () => "",
      readLinks: async () => [],
    }),
  });
  process.env.LILAC_ECHO_LOG = log;
  try {
    await orchestrator.route("hello");
    const first = await readFile(log, "utf8");
    assert.match(first, /Alpha curve/);
    assert.match(first, /map\.md/);
    assert.equal(JSON.parse(first)[0].text, "hello");

    await writeFile(
      path.join(dir, "note.md"),
      "A damped oscillator moves as $x(t) = e^{-\\gamma t} \\cos(\\omega t)$.\n",
    );
    await orchestrator.route("again");
    const second = await readFile(log, "utf8");
    assert.match(second, /e\^-gamma t cos\(omega t\)/);
    assert.doesNotMatch(second, /\\gamma/);
    assert.doesNotMatch(second, /Alpha curve/);

    const hidden = await readFile(path.join(dir, MAP_FILE), "utf8");
    assert.match(hidden, /e\^-gamma t cos\(omega t\)/);
    assert.equal((await project.listFiles()).includes(MAP_FILE), false);
    await exec("git", ["-C", dir, "check-ignore", MAP_FILE]);
  } finally {
    delete process.env.LILAC_ECHO_LOG;
    await orchestrator.close();
    map.close();
    project.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("an external edit refreshes the map without a prompt", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-map-"));
  await writeFile(path.join(dir, "note.md"), "Alpha curve.\n");
  const project = await openProject(dir);
  const research = await openResearch(dir);
  const map = openMap(project, research);
  const seen: string[] = [];
  map.onUpdate((markdown) => seen.push(markdown));
  try {
    await writeFile(path.join(dir, "note.md"), "Gamma sets the envelope.\n");
    for (let i = 0; i < 50 && !seen.some((markdown) => markdown.includes("Gamma sets the envelope")); i++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.ok(seen.some((markdown) => markdown.includes("Gamma sets the envelope")));
  } finally {
    map.close();
    project.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("the map names a directory symlink the file list leaves out", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-map-"));
  const outside = await mkdtemp(path.join(tmpdir(), "lilac-map-env-"));
  await writeFile(path.join(dir, "GridInverterFRT.mo"), "model GridInverterFRT\nend GridInverterFRT;\n");
  await mkdir(path.join(dir, "results"), { recursive: true });
  await writeFile(path.join(dir, "results", "plot.png"), "png");
  await mkdir(path.join(outside, "hud-rlc-env"), { recursive: true });
  await writeFile(path.join(outside, "hud-rlc-env", "Lib.mo"), "lib\n");
  await symlink(path.join(outside, "hud-rlc-env"), path.join(dir, "hud-rlc-env"));
  const project = await openProject(dir);
  const research = await openResearch(dir);
  const map = openMap(project, research);
  try {
    const markdown = await map.sync();
    assert.match(markdown, /GridInverterFRT\.mo/);
    assert.match(markdown, /hud-rlc-env\/` — Directory link/);
  } finally {
    map.close();
    project.close();
    await rm(dir, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("the map keeps questions and stays short", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-map-"));
  await writeFile(path.join(dir, "note.md"), "# Title\n\nThe envelope decays.\n");
  for (let i = 0; i < 25; i++) await writeFile(path.join(dir, `extra-${i}.txt`), `file ${i}\n`);
  const project = await openProject(dir);
  const research = await openResearch(dir);
  try {
    await research.ensureQuestion("damping-envelope", "How does damping shape the envelope?");
    await research.addTask("damping-envelope", "Measure the envelope.", { id: "measure-envelope" });
    await research.addFinding("measure-envelope", "Gamma sets the envelope.");
    const map = openMap(project, research);
    const markdown = await map.sync();
    map.close();
    assert.match(markdown, /The envelope decays/);
    assert.match(markdown, /open · `damping-envelope`/);
    assert.match(markdown, /done · `measure-envelope`/);
    assert.match(markdown, /Gamma sets the envelope/);
    assert.match(markdown, /and \d+ more/);
    assert.ok(markdown.length < 4000);
  } finally {
    project.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("the sample welcome note is the introduction, not a test sentence", async () => {
  const welcome = await readFile(new URL("../../examples/welcome/welcome.md", import.meta.url), "utf8");
  assert.match(welcome, /A research workspace where/);
  assert.doesNotMatch(welcome, /Beta is the new curve/);
});

test("promptWithContext keeps the user text and attaches each context", () => {
  const blocks = promptWithContext("hello", [
    { uri: "file:///tmp/proj/.lilac/map.md", text: "# Project map\n\n- `note.md` — Alpha curve." },
  ]);
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks[0], { type: "text", text: "hello" });
  const map = blocks[1];
  assert.equal(map?.type, "resource");
  if (map?.type !== "resource" || !("text" in map.resource)) assert.fail("map was not attached");
  assert.match(map.resource.text, /Alpha curve/);
  assert.match(map.resource.uri, /map\.md$/);
  assert.equal(promptWithContext("hi", []).length, 1);
});
