import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parse } from "smol-toml";
import { openProject, type ProjectConfig } from "../project.js";
import type { ChannelTopology } from "../protocol.js";
import { rosterFromConfig } from "./roster.js";
import {
  applyMode,
  cutLink,
  reaches,
  recipients,
  toggleLink,
  topologyFromConfig,
  visibleLinks,
  writeChannelTopology,
} from "./topology.js";
import { saveChannelTopology } from "./topology-file.js";

const roster = rosterFromConfig({});

test("a missing [channel] table is the star, and a bad mode is refused", () => {
  assert.equal(topologyFromConfig({}).mode, "central");
  assert.deepEqual(recipients(topologyFromConfig({}), roster, "Theory"), ["Lead"]);
  assert.deepEqual(recipients(topologyFromConfig({}), roster, "Lead"), [
    "Theory",
    "Numerics",
    "Reviewer",
    "Checker",
  ]);
  assert.throws(
    () => topologyFromConfig({ channel: { topology: "mesh" } }),
    /topology must be central, full, or custom/,
  );
});

test("full reaches every other member, and a directed custom link does not reach back", () => {
  const full: ChannelTopology = { mode: "full", links: [] };
  assert.equal(reaches(full, roster, "Theory", "Numerics"), true);
  assert.equal(reaches(full, roster, "Theory", "Theory"), false);
  const custom: ChannelTopology = {
    mode: "custom",
    links: [{ from: "Theory", to: "Numerics", directed: true }],
  };
  assert.equal(reaches(custom, roster, "Theory", "Numerics"), true);
  assert.equal(reaches(custom, roster, "Numerics", "Theory"), false);
  assert.equal(reaches(custom, roster, "theory", "numerics"), true);
  assert.deepEqual(recipients(custom, roster, "Theory"), ["Numerics"]);
});

test("visible lines follow the mode, and custom starts from the star when nothing is saved", () => {
  assert.deepEqual(
    visibleLinks({ mode: "central", links: [] }, roster).map((link) => link.to),
    ["Theory", "Numerics", "Reviewer", "Checker"],
  );
  assert.equal(visibleLinks({ mode: "full", links: [] }, roster).length, 10);
  const seeded = applyMode({ mode: "central", links: [] }, "custom", roster);
  assert.equal(seeded.mode, "custom");
  assert.equal(seeded.links.length, 4);
  const kept = applyMode({ mode: "full", links: [{ from: "Theory", to: "Numerics" }] }, "custom", roster);
  assert.deepEqual(kept.links, [{ from: "Theory", to: "Numerics" }]);
});

test("a drag adds a link and the next drag cuts it; Alt-drag points one way", () => {
  const once = toggleLink([], "Theory", "Numerics");
  assert.deepEqual(once, [{ from: "Theory", to: "Numerics" }]);
  assert.deepEqual(toggleLink(once, "Numerics", "Theory"), []);
  const arrow = toggleLink(once, "Theory", "Numerics", true);
  assert.deepEqual(arrow, [{ from: "Theory", to: "Numerics", directed: true }]);
  assert.deepEqual(cutLink(arrow, "Numerics", "Theory"), []);
});

test("[channel] round-trips through lilac.toml and leaves the rest of the file", () => {
  const before = `# keep\n[budget]\nmax_usd = 2\n\n[[agent]]\nname = "Lead"\nharness = "claude-code"\ncoordinator = true\n`;
  const custom: ChannelTopology = {
    mode: "custom",
    links: [{ from: "Theory", to: "Numerics", directed: true }],
  };
  const written = writeChannelTopology(before, custom);
  assert.match(written, /# keep/);
  assert.match(written, /max_usd = 2/);
  assert.match(written, /\[\[agent\]\]/);
  const parsed = topologyFromConfig(parse(written) as ProjectConfig);
  assert.deepEqual(parsed, custom);
  const again = writeChannelTopology(written, { mode: "central", links: [] });
  assert.equal(topologyFromConfig(parse(again) as ProjectConfig).mode, "central");
  assert.doesNotMatch(again, /\[\[channel\.links\]\]/);
  assert.match(again, /# keep/);
  const twice = writeChannelTopology(again, custom);
  assert.equal(writeChannelTopology(twice, custom), twice);
});

test("saveChannelTopology writes lilac.toml and the open project sees it", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-topology-"));
  let project: Awaited<ReturnType<typeof openProject>> | undefined;
  try {
    await writeFile(path.join(dir, "lilac.toml"), "# mine\n\n[budget]\nmax_usd = 1\n");
    project = await openProject(dir);
    const saved = await saveChannelTopology(project, {
      mode: "full",
      links: [{ from: "Lead", to: "Theory" }],
    });
    assert.equal(saved.mode, "full");
    assert.deepEqual(saved.links, [{ from: "Lead", to: "Theory" }]);
    const disk = await readFile(path.join(dir, "lilac.toml"), "utf8");
    assert.match(disk, /# mine/);
    assert.match(disk, /topology = "full"/);
    assert.equal(project.config.channel?.topology, "full");
    const back = await saveChannelTopology(project, { mode: "central", links: [] });
    assert.equal(back.mode, "central");
    assert.deepEqual(back.links, []);
  } finally {
    project?.close();
    await rm(dir, { recursive: true, force: true });
  }
});
