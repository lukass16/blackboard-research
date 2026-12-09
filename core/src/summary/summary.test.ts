import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { callSummaryTool } from "./mcp.js";
import { adoptNotes, readSummary, SUMMARY_FILE, SUMMARY_LIMIT, writeSummary } from "./store.js";

/** The starter NOTES.md a new project used to get, headings and all. */
const STARTER = `# Notes

The running summary of this project. You and the agents keep it short; long output goes in files,
linked from here.

## Current question

## Key findings

## Open issues

## Next steps
`;

test("a summary is stored under .lilac and a long one is refused", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-summary-"));
  try {
    assert.equal(await readSummary(root), "");
    assert.equal(await writeSummary(root, "  About damping.\n"), "About damping.");
    assert.equal(await readFile(path.join(root, SUMMARY_FILE), "utf8"), "About damping.\n");
    await assert.rejects(() => writeSummary(root, "x".repeat(SUMMARY_LIMIT + 1)), /limit/);
    assert.equal(await readSummary(root), "About damping.");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an existing NOTES.md is adopted only when it is a short plain file with real content", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-summary-"));
  try {
    await writeFile(path.join(root, "NOTES.md"), STARTER);
    assert.equal(await adoptNotes(root), false);
    assert.equal(await readSummary(root), "");

    await writeFile(path.join(root, "NOTES.md"), `${STARTER}\nDamping sets the decay.\n`);
    assert.equal(await adoptNotes(root), true);
    assert.match(await readSummary(root), /Damping sets the decay/);
    // The person's file stays, and a second open does not write over the summary.
    assert.match(await readFile(path.join(root, "NOTES.md"), "utf8"), /Damping sets the decay/);
    await writeSummary(root, "Kept.");
    assert.equal(await adoptNotes(root), false);
    assert.equal(await readSummary(root), "Kept.");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a symlink, a folder, or a long NOTES.md is left alone", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-summary-"));
  try {
    await symlink(path.join(root, "elsewhere.md"), path.join(root, "NOTES.md"));
    assert.equal(await adoptNotes(root), false);
    await rm(path.join(root, "NOTES.md"));

    await mkdir(path.join(root, "NOTES.md"));
    assert.equal(await adoptNotes(root), false);
    await rm(path.join(root, "NOTES.md"), { recursive: true });

    await writeFile(path.join(root, "NOTES.md"), `${"finding\n".repeat(400)}`);
    assert.equal(await adoptNotes(root), false);
    assert.equal(await readSummary(root), "");
    assert.equal((await lstat(path.join(root, "NOTES.md"))).isFile(), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the summary tools read and replace through the core", async () => {
  let text = "About damping.";
  const call = async (method: string, params: unknown) => {
    if (method === "summary/read") return { text };
    if (method === "summary/write") {
      text = (params as { text: string }).text.trim();
      return { text };
    }
    throw new Error(method);
  };
  assert.equal(await callSummaryTool("read_summary", {}, call), "About damping.");
  assert.match(String(await callSummaryTool("update_summary", { text: "Next: the fit." }, call)), /Saved/);
  assert.equal(text, "Next: the fit.");
  assert.equal(await callSummaryTool("list_tasks", {}, call), undefined);
  await assert.rejects(() => callSummaryTool("update_summary", {}, call), /Need a text/);
});
