import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  attachmentPromptBlock,
  blocksForAgent,
  isLongPaste,
  MAX_ATTACHMENT_BYTES,
  PASTE_CHIP_CHARS,
  PASTE_CHIP_LINES,
  pasteChipLabel,
  WARN_ATTACHMENT_BYTES,
} from "./attachment-prompt.js";
import { attachmentContentBlocks, materializeAttachment, stageAttachments } from "./attachments.js";

async function tempDir() {
  // macOS tmp is a symlink (/var → /private/var). The core stores a real project root.
  return realpath(await mkdtemp(path.join(tmpdir(), "lilac-attach-")));
}

test("a file outside the project is copied under .lilac/attachments and named by content", async () => {
  const root = await tempDir();
  const outside = await tempDir();
  try {
    await writeFile(path.join(outside, "plot.png"), "png-bytes");
    await writeFile(path.join(outside, "secret.txt"), "do not read");
    const [staged] = await stageAttachments(root, [{ kind: "path", path: path.join(outside, "plot.png") }]);
    const hash = createHash("sha256").update("png-bytes").digest("hex").slice(0, 12);
    assert.equal(staged?.path, `.lilac/attachments/${hash}-plot.png`);
    assert.equal(staged?.role, "image");
    assert.equal(staged?.mime, "image/png");
    assert.equal(await readFile(path.join(root, staged?.path ?? ""), "utf8"), "png-bytes");
    await assert.rejects(readFile(path.join(root, "secret.txt"), "utf8"));
    assert.equal(await readFile(path.join(outside, "secret.txt"), "utf8"), "do not read");
  } finally {
    await rm(root, { recursive: true });
    await rm(outside, { recursive: true });
  }
});

test("a project file is referenced and not copied", async () => {
  const root = await tempDir();
  try {
    await mkdir(path.join(root, "notes"));
    await writeFile(path.join(root, "notes", "report.pdf"), "pdf");
    const [staged] = await stageAttachments(root, [
      { kind: "path", path: path.join(root, "notes", "report.pdf") },
    ]);
    assert.equal(staged?.path, "notes/report.pdf");
    assert.equal(staged?.role, "pdf");
    await assert.rejects(stat(path.join(root, ".lilac", "attachments")));
  } finally {
    await rm(root, { recursive: true });
  }
});

test("a directory is refused and a traversal name cannot leave the attachments folder", async () => {
  const root = await tempDir();
  const outside = await tempDir();
  try {
    await mkdir(path.join(outside, "folder"));
    await assert.rejects(
      stageAttachments(root, [{ kind: "path", path: path.join(outside, "folder") }]),
      /not a file/,
    );
    const [staged] = await stageAttachments(root, [
      { kind: "bytes", name: "../../secret.txt", base64: Buffer.from("safe").toString("base64") },
    ]);
    assert.equal(staged?.name, "secret.txt");
    assert.match(staged?.path ?? "", /^\.lilac\/attachments\/[0-9a-f]+-secret\.txt$/);
    assert.equal(await readFile(path.join(root, staged?.path ?? ""), "utf8"), "safe");
    await assert.rejects(readFile(path.join(root, "secret.txt"), "utf8"));
  } finally {
    await rm(root, { recursive: true });
    await rm(outside, { recursive: true });
  }
});

test("a symlink is copied as a regular file and the outside target is left unchanged", async () => {
  const root = await tempDir();
  const outside = await tempDir();
  try {
    const target = path.join(outside, "note.txt");
    await writeFile(target, "outside");
    const link = path.join(outside, "link.txt");
    await symlink(target, link);
    const [staged] = await stageAttachments(root, [{ kind: "path", path: link }]);
    const copied = path.join(root, staged?.path ?? "");
    assert.equal(await readFile(copied, "utf8"), "outside");
    assert.equal((await lstat(copied)).isSymbolicLink(), false);
    assert.equal(await readFile(target, "utf8"), "outside");
  } finally {
    await rm(root, { recursive: true });
    await rm(outside, { recursive: true });
  }
});

test("oversize files are refused and large files carry a warning", async () => {
  const root = await tempDir();
  try {
    await assert.rejects(
      stageAttachments(
        root,
        [{ kind: "bytes", name: "big.bin", base64: Buffer.from("abcdef").toString("base64") }],
        {
          maxBytes: 4,
        },
      ),
      /attachment limit/,
    );
    const [staged] = await stageAttachments(
      root,
      [{ kind: "bytes", name: "mid.bin", base64: Buffer.from("abcdef").toString("base64") }],
      { maxBytes: 20, warnBytes: 4 },
    );
    assert.match(staged?.warning ?? "", /Large file/);
    assert.equal(MAX_ATTACHMENT_BYTES, 25 * 1024 * 1024);
    assert.equal(WARN_ATTACHMENT_BYTES, 8 * 1024 * 1024);
  } finally {
    await rm(root, { recursive: true });
  }
});

test("a modest paste stays in the prompt and a huge paste is saved by path", async () => {
  const root = await tempDir();
  try {
    const modest = await stageAttachments(root, [{ kind: "paste", text: "hello\nthere" }]);
    assert.equal(modest[0]?.text, "hello\nthere");
    assert.equal(modest[0]?.path, undefined);
    assert.match(attachmentPromptBlock(modest), /```pasted\nhello\nthere\n```/);
    const huge = "x".repeat(50);
    const [saved] = await stageAttachments(root, [{ kind: "paste", text: huge }], { inlineChars: 10 });
    assert.equal(saved?.text, undefined);
    assert.ok(saved?.path);
    assert.match(saved.path, /^\.lilac\/attachments\/[0-9a-f]+-paste\.txt$/);
    assert.equal(await readFile(path.join(root, saved.path), "utf8"), huge);
    assert.match(attachmentPromptBlock([saved]), /Pasted text saved at/);
  } finally {
    await rm(root, { recursive: true });
  }
});

test("image and pdf blocks come from the project copy, and images can be withheld", async () => {
  const root = await tempDir();
  const outside = await tempDir();
  try {
    await writeFile(path.join(outside, "plot.png"), "png");
    await writeFile(path.join(outside, "paper.pdf"), "pdf");
    const staged = await stageAttachments(root, [
      { kind: "path", path: path.join(outside, "plot.png") },
      { kind: "path", path: path.join(outside, "paper.pdf") },
    ]);
    const blocks = await attachmentContentBlocks(root, root, staged);
    assert.equal(blocks[0]?.type, "image");
    if (blocks[0]?.type === "image") assert.equal(Buffer.from(blocks[0].data, "base64").toString(), "png");
    assert.equal(blocks[1]?.type, "resource_link");
    if (blocks[1]?.type === "resource_link") {
      assert.equal(blocks[1].mimeType, "application/pdf");
      assert.match(blocks[1].uri, /paper\.pdf$/);
    }
    assert.deepEqual(
      blocksForAgent(blocks, false).map((block) => block.type),
      ["resource_link"],
    );
    const png = staged[0];
    assert.ok(png);
    const worker = path.join(root, "wt");
    await materializeAttachment(root, worker, png);
    assert.equal(await readFile(path.join(worker, png.path ?? ""), "utf8"), "png");
  } finally {
    await rm(root, { recursive: true });
    await rm(outside, { recursive: true });
  }
});

test("a short paste stays in the input and a long one is labeled by its line count", () => {
  assert.equal(isLongPaste("x".repeat(PASTE_CHIP_CHARS)), false);
  assert.equal(isLongPaste("x".repeat(PASTE_CHIP_CHARS + 1)), true);
  assert.equal(isLongPaste("a\n".repeat(PASTE_CHIP_LINES - 1).trimEnd()), false);
  assert.equal(isLongPaste(`${"a\n".repeat(PASTE_CHIP_LINES - 1)}a`), true);
  assert.equal(pasteChipLabel(1240), "Pasted text, 1,240 lines");
});
