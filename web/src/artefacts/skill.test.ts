import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { LIBS } from "@lilac/artefact-viewer";

// The agent skill is Lilac's; the libraries it names must be the ones the viewer package knows.
test("every library the agent skill names ships with the app", async () => {
  const skill = await readFile(new URL("../../../core/skills/artefacts/SKILL.md", import.meta.url), "utf8");
  const named = [...skill.matchAll(/`lilac:lib\/<name>`: ([\s\S]*?)\. Nothing/g)][0]?.[1] ?? "";
  const listed = [...named.matchAll(/`([\w.-]+)`/g)].map((match) => match[1]);
  assert.deepEqual(listed, [...LIBS]);
  // And the templates only load names from that list.
  const loaded = [...skill.matchAll(/lilac:lib\/([\w.-]+)/g)].map((match) => match[1] ?? "");
  assert.ok(loaded.every((name) => (LIBS as readonly string[]).includes(name)));
});
