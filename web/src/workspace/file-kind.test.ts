import assert from "node:assert/strict";
import { test } from "node:test";
import { fileKind } from "./file-kind.js";

test("folders show open or closed", () => {
  assert.equal(fileKind("approaches", true, false), "folder");
  assert.equal(fileKind("approaches", true, true), "folder-open");
});

test("files are told apart by extension, case-insensitively", () => {
  assert.equal(fileKind("identity-2mode.md"), "markdown");
  assert.equal(fileKind("train.py"), "code");
  for (const name of ["lilac.toml", "demo.yaml", "a.yml", "b.json"]) assert.equal(fileKind(name), "config");
  assert.equal(fileKind("library.bib"), "bib");
  assert.equal(fileKind("fig.PNG"), "image");
  assert.equal(fileKind("uv.lock"), "lock");
  assert.equal(fileKind("main.cpp"), "code");
  assert.equal(fileKind("paper.tex"), "code");
});

test("papers and artefacts get their own icons", () => {
  assert.equal(fileKind("kerr-solitons.PDF"), "pdf");
  assert.equal(fileKind("dispersion-plot.html"), "artefact");
  assert.equal(fileKind("old.htm"), "artefact");
});

test("anything else is a generic file", () => {
  assert.equal(fileKind("Makefile"), "file");
  assert.equal(fileKind("notes.xyz"), "file");
});

test("a PDF is a PDF whatever its case, spaces or dots", () => {
  for (const name of ["Kerr solitons (2019).pdf", "arXiv.2401.12345v2.PDF", "draft.final.Pdf"])
    assert.equal(fileKind(name), "pdf");
});
