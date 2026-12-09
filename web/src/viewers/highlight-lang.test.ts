import assert from "node:assert/strict";
import { test } from "node:test";
import { languageFromExtension, languageFromFence } from "./highlight-lang.js";

test("a file extension picks a highlighter, and an unknown file does not", () => {
  assert.equal(languageFromExtension("train.py"), "python");
  assert.equal(languageFromExtension("main.TSX"), "typescript");
  assert.equal(languageFromExtension("page.HTML"), "html");
  assert.equal(languageFromExtension("notes.tex"), "stex");
  assert.equal(languageFromExtension("data.toml"), "toml");
  assert.equal(languageFromExtension("readme.md"), undefined);
  assert.equal(languageFromExtension("model.pt"), undefined);
  assert.equal(languageFromExtension("notes.txt"), "text");
});

test("a fence info string picks a highlighter, and an unknown fence stays plain", () => {
  assert.equal(languageFromFence("python"), "python");
  assert.equal(languageFromFence("py"), "python");
  assert.equal(languageFromFence("ts"), "typescript");
  assert.equal(languageFromFence("TSX"), "typescript");
  assert.equal(languageFromFence("jsx"), "javascript");
  assert.equal(languageFromFence("bash"), "shell");
  assert.equal(languageFromFence("yml"), "yaml");
  assert.equal(languageFromFence("json"), "json");
  assert.equal(languageFromFence("toml"), "toml");
  assert.equal(languageFromFence("markdown"), "markdown");
  assert.equal(languageFromFence("md"), "markdown");
  assert.equal(languageFromFence("html"), "html");
  assert.equal(languageFromFence("css"), "css");
  assert.equal(languageFromFence("rust"), "rust");
  assert.equal(languageFromFence("go"), "go");
  assert.equal(languageFromFence("c"), "c");
  assert.equal(languageFromFence("c++"), "cpp");
  assert.equal(languageFromFence("java"), "java");
  assert.equal(languageFromFence("sql"), "sql");
  assert.equal(languageFromFence("LaTeX"), "stex");
  assert.equal(languageFromFence("{.python}"), "python");
  assert.equal(languageFromFence("ts title"), "typescript");
  assert.equal(languageFromFence("txt"), undefined);
  assert.equal(languageFromFence("brainfuck"), undefined);
  assert.equal(languageFromFence(""), undefined);
  assert.equal(languageFromFence(undefined), undefined);
});
