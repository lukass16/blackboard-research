import assert from "node:assert/strict";
import { test } from "node:test";
import { codeLanguage, decodeBase64, formatSize, imageMime, looksBinary, viewerKind } from "./viewer-kind.js";

test("files are routed to a viewer by extension, case-insensitively", () => {
  assert.equal(viewerKind("idea.md"), "note");
  assert.equal(viewerKind("Paper.PDF"), "pdf");
  assert.equal(viewerKind("fig.webp"), "image");
  for (const name of ["a.py", "a.ts", "a.json", "a.toml", "a.yaml", "a.sh", "a.cpp", "a.tex"]) {
    assert.equal(viewerKind(name), "code", name);
  }
  assert.equal(viewerKind("model.pt"), "other");
  assert.equal(viewerKind("Makefile"), "other");
});

test("language and image type follow the extension", () => {
  assert.equal(codeLanguage("train.py"), "python");
  assert.equal(codeLanguage("main.TSX"), "typescript");
  assert.equal(codeLanguage("model.pt"), undefined);
  assert.equal(imageMime("a.svg"), "image/svg+xml");
});

test("binary is a NUL byte; sizes read in human units", () => {
  assert.equal(looksBinary(new Uint8Array([104, 105])), false);
  assert.equal(looksBinary(new Uint8Array([104, 0, 105])), true);
  assert.equal(formatSize(512), "512 B");
  assert.equal(formatSize(1536), "1.5 KB");
  assert.equal(formatSize(5 * 1024 * 1024), "5.0 MB");
  assert.deepEqual([...decodeBase64("aGk=")], [104, 105]);
});
