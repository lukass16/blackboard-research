import assert from "node:assert/strict";
import { test } from "node:test";
import type { ArtefactEntry } from "@lilac/core/protocol";
import { isTyping, newestNewArtefact } from "./auto-open";

const entry = (path: string): ArtefactEntry => ({
  path,
  type: "note",
  title: path,
  modifiedAt: 0,
  kept: true,
});

test("only an artefact that was not listed before counts as new, newest first", () => {
  const entries = [entry("artefacts/c.html"), entry("artefacts/b.html"), entry("artefacts/a.html")];
  // The first list is what was already there at launch.
  assert.equal(newestNewArtefact(undefined, entries), undefined);
  assert.equal(
    newestNewArtefact(["artefacts/a.html", "artefacts/b.html", "artefacts/c.html"], entries),
    undefined,
  );
  assert.equal(
    newestNewArtefact(["artefacts/a.html", "artefacts/b.html"], entries)?.path,
    "artefacts/c.html",
  );
  // Several at once (a branch switch): the newest wins, so the window opens once.
  assert.equal(newestNewArtefact(["artefacts/a.html"], entries)?.path, "artefacts/c.html");
});

test("typing means an unsent draft or a focused editor, not an idle empty composer", () => {
  assert.equal(isTyping(null), false);
  assert.equal(isTyping({ tagName: "BODY" }), false);
  assert.equal(isTyping({ tagName: "TEXTAREA", value: "" }), false);
  assert.equal(isTyping({ tagName: "TEXTAREA", value: "Explain the reward" }), true);
  assert.equal(isTyping({ tagName: "INPUT", value: "env" }), true);
  assert.equal(isTyping({ tagName: "DIV", isContentEditable: true }), true);
});
