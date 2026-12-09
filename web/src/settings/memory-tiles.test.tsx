import assert from "node:assert/strict";
import { test } from "node:test";
import type { MemoryFile } from "@lilac/core/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryTiles, summarizeMemory } from "./MemoryTiles";

const file = (scope: MemoryFile["scope"], size: number, limit: number, name?: string): MemoryFile => ({
  scope,
  name,
  title: "",
  size,
  limit,
});

const files = [
  file("memory", 7000, 8000),
  file("notepad", 400, 4000),
  file("topic", 6000, 12000, "bound"),
  file("topic", 100, 12000, "fit"),
];

test("memory and notepad show tokens of their limit, topics and threads show a count", () => {
  const [memory, notepad, topics, threads] = summarizeMemory(files);
  assert.deepEqual([memory?.big, memory?.unit], ["1.8k", "of 2k tokens"]);
  assert.deepEqual([notepad?.big, notepad?.unit], ["100", "of 1k tokens"]);
  assert.deepEqual([topics?.big, topics?.unit], ["2", "files"]);
  assert.deepEqual([threads?.big, threads?.unit], ["0", "files"]);
  // A folder's meter is its fullest file.
  assert.equal(topics?.fill, 0.5);
});

test("four tiles, and a nearly full meter is marked", () => {
  const html = renderToStaticMarkup(<MemoryTiles files={files} selected="memory" onSelect={() => {}} />);
  for (const label of ["Memory", "Notepad", "Topics", "Threads"])
    assert.match(html, new RegExp(`>${label}<`));
  assert.match(html, /aria-pressed="true"/);
  assert.equal(html.match(/data-near-full="true"/g)?.length, 1);
});
