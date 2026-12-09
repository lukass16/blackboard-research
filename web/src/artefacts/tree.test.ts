import assert from "node:assert/strict";
import { test } from "node:test";
import type { ArtefactEntry } from "@lilac/core/protocol";
import { groupEntries, treeFiles } from "./tree";

const entry = (path: string, title: string, kept = true): ArtefactEntry => ({
  path,
  title,
  kept,
  type: "note",
  modifiedAt: 0,
});

test("artefact files leave the tree for the group; other files stay", () => {
  const files = [
    "artefacts/envelope-fit.html",
    "artefacts/fits/gamma.html",
    "artefacts/data.csv",
    "artefacts/.drafts/x.html",
    "page.html",
    "notes.md",
  ];
  assert.deepEqual(treeFiles(files), [
    "artefacts/data.csv",
    "artefacts/.drafts/x.html",
    "page.html",
    "notes.md",
  ]);
});

test("the group lists every artefact, kept or not, that matches the search", () => {
  const entries = [
    entry("artefacts/envelope-fit.html", "Envelope fit"),
    entry("artefacts/sweep.html", "Gamma sweep"),
    entry(".lilac/views/fresh.html", "Fresh view", false),
  ];
  assert.deepEqual(
    groupEntries(entries, "").map((item) => item.title),
    ["Envelope fit", "Gamma sweep", "Fresh view"],
  );
  assert.deepEqual(
    groupEntries(entries, "gamma").map((item) => item.title),
    ["Gamma sweep"],
  );
  // The search also matches the file name, as it does for the tree.
  assert.deepEqual(
    groupEntries(entries, "envelope-fit").map((item) => item.title),
    ["Envelope fit"],
  );
});
