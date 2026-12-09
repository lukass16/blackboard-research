import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  attachmentLimitError,
  ChatDrop,
  ComposerChips,
  composerDropKind,
  dragHasFiles,
  mergePendingFiles,
  pendingFilesFromTree,
} from "./attachments-ui";

test("a file chip shows the icon, the name, the size, and the full path on hover", () => {
  const html = renderToStaticMarkup(
    <ComposerChips
      files={[{ id: "1", name: "plot.png", bytes: 400, source: "/home/me/plot.png" }]}
      pastes={[]}
      onRemoveFile={() => {}}
      onRemovePaste={() => {}}
    />,
  );
  assert.match(html, /data-kind="image"/);
  assert.match(html, /plot\.png/);
  assert.match(html, /400B/);
  assert.match(html, /title="\/home\/me\/plot\.png"/);
  assert.match(html, /aria-label="Remove plot\.png"/);
});

test("a long paste is a chip, and opening it shows the text", () => {
  const html = renderToStaticMarkup(
    <ComposerChips
      files={[]}
      pastes={[{ id: "p", text: "the whole paste", lines: 1240 }]}
      onRemoveFile={() => {}}
      onRemovePaste={() => {}}
      openPasteId="p"
    />,
  );
  assert.match(html, /Pasted text, 1,240 lines/);
  assert.match(html, /the whole paste/);
  assert.match(html, /aria-expanded="true"/);
  assert.match(html, /aria-label="Remove pasted text"/);
});

test("a selection chip shows a short preview and its source, and opens to the full text", () => {
  const text = "The envelope stays smooth when the step is under two over gamma.";
  const html = renderToStaticMarkup(
    <ComposerChips
      files={[]}
      pastes={[
        { id: "q", text, lines: 1, source: "Theory" },
        { id: "f", text: "the step is 0.01", lines: 1, source: "src/fit.py" },
      ]}
      onRemoveFile={() => {}}
      onRemovePaste={() => {}}
      openPasteId="q"
      members={[
        { name: "Theory", role: "Theory", harness: "claude-code", color: "#8eb4d4", coordinator: false },
      ]}
    />,
  );
  assert.match(html, /The envelope stays smooth when the step i…/);
  assert.match(html, /class="file-chip-source" style="--agent-color:var\(--agent-sky\)">Theory</);
  assert.match(html, /class="paste-popover-source" style="--agent-color:var\(--agent-sky\)">Theory</);
  assert.match(html, new RegExp(text.replace(/[.*]/g, "\\$&")));
  assert.match(html, /fit\.py/);
  assert.match(html, /aria-expanded="true"/);
  assert.match(html, /aria-label="Remove selection from Theory"/);
  assert.match(html, /aria-label="Remove selection from fit\.py"/);
  assert.match(html, /data-open=""/);
  assert.match(html, /paste-popover-close/);
});

test("a tree drop adds one chip per file, skips folders, and does not repeat a path", () => {
  const incoming = pendingFilesFromTree([
    { path: "/lab/src/run.py", folder: false },
    { path: "/lab/notes", folder: true },
    { path: "/lab/src/run.py", folder: false },
    { path: "/lab/README.md", folder: false },
  ]);
  assert.deepEqual(
    incoming.map((file) => file.name),
    ["run.py", "README.md"],
  );
  assert.equal(incoming[0].bytes, undefined);
  assert.equal(incoming[0].source, "/lab/src/run.py");
  const merged = mergePendingFiles(
    [{ id: "/lab/README.md", name: "README.md", source: "/lab/README.md" }],
    incoming,
  );
  assert.deepEqual(
    merged.map((file) => file.source),
    ["/lab/README.md", "/lab/src/run.py"],
  );
  const html = renderToStaticMarkup(
    <ComposerChips files={incoming} pastes={[]} onRemoveFile={() => {}} onRemovePaste={() => {}} />,
  );
  assert.match(html, /run\.py/);
  assert.equal(html.includes("file-chip-size"), false);
});

test("the composer tells a tree drag from a Finder drop", () => {
  assert.equal(composerDropKind(undefined), null);
  assert.equal(composerDropKind(["text/plain"]), null);
  assert.equal(composerDropKind(["application/x-lilac-tree"]), "tree");
  assert.equal(composerDropKind(["Files"]), "files");
});

test("the chat column drop overlay is hidden until a file drag", () => {
  assert.equal(dragHasFiles(["text/plain"]), false);
  assert.equal(dragHasFiles(["Files"]), true);
  const html = renderToStaticMarkup(
    <ChatDrop attachFiles={{ current: null }}>
      <p>channel</p>
    </ChatDrop>,
  );
  assert.match(html, /channel/);
  assert.equal(html.includes("Drop files to attach"), false);
});

test("the limit holds each file, or all waiting uploads together when they share one relay frame", () => {
  const MiB = 1024 * 1024;
  assert.equal(attachmentLimitError("a.bin", 20 * MiB, 0, 23 * MiB, true), undefined);
  // A second 20 MiB file would make a 40 MiB frame.
  assert.equal(
    attachmentLimitError("b.bin", 20 * MiB, 20 * MiB, 23 * MiB, true),
    "b.bin is over the 23MB attachment limit",
  );
  // Without a shared frame the same pair is fine, and one oversized file is not.
  assert.equal(attachmentLimitError("b.bin", 20 * MiB, 20 * MiB, 25 * MiB, false), undefined);
  assert.equal(
    attachmentLimitError("c.bin", 26 * MiB, 0, 25 * MiB, false),
    "c.bin is over the 25MB attachment limit",
  );
  assert.match(attachmentLimitError("d.bin", 2 * MiB, 0, 1.5 * MiB, true) ?? "", /over the 1\.5MB/);
});
