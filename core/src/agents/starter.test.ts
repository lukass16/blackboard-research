import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { openProject } from "../project.js";
import { registerAgents } from "./registry.js";
import { addStarterAgent } from "./starter.js";

test("a starter agent is appended to lilac.toml, keeps what was there, and launches", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-starter-"));
  await writeFile(path.join(dir, "lilac.toml"), "# my settings\n[budget]\nmax_usd = 2\n");
  const project = await openProject(dir);
  try {
    await addStarterAgent(project, "opencode");
    await addStarterAgent(project, "claude");

    const text = await readFile(path.join(dir, "lilac.toml"), "utf8");
    assert.match(
      text,
      /^# my settings\n\[budget\]\nmax_usd = 2\n\n\[agents\.opencode\]\nprovider = "openrouter"/,
    );
    // Only names a provider: no key ever lands in the file.
    assert.doesNotMatch(text, /key/i);
    // The open project and its launchable agents follow the file, the first added staying the default.
    assert.deepEqual(Object.keys(project.config.agents ?? {}), ["opencode", "claude"]);
    assert.deepEqual(Object.keys(registerAgents(project.config.agents)), ["opencode", "claude", "echo"]);

    await assert.rejects(addStarterAgent(project, "opencode"), /already has \[agents\.opencode\]/);
  } finally {
    project.close();
  }
});

test("the codex starter names a provider, no model and no key", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-starter-"));
  const project = await openProject(dir);
  try {
    await addStarterAgent(project, "codex");
    const text = await readFile(path.join(dir, "lilac.toml"), "utf8");
    assert.equal(text, '[agents.codex]\nprovider = "openai"\n');
    const { codex } = registerAgents(project.config.agents);
    assert.equal(codex.command, "codex-acp");
  } finally {
    project.close();
  }
});

test("a starter agent creates lilac.toml in a folder that has none", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-starter-"));
  const project = await openProject(dir);
  try {
    await addStarterAgent(project, "claude");
    assert.equal(
      await readFile(path.join(dir, "lilac.toml"), "utf8"),
      '[agents.claude]\nprovider = "anthropic"\nmodel = "claude-haiku-4-5"\n',
    );
  } finally {
    project.close();
  }
});
