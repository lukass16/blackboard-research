import assert from "node:assert/strict";
import { test } from "node:test";
import type { GraphSummary, RosterMember, TrackedTask } from "@lilac/core/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { GraphGallery } from "./GraphGallery";

const roster: RosterMember[] = [
  { name: "Lead", role: "lead", harness: "claude-code", color: "#a89bcc", coordinator: true },
];
const task = (code: string, over: Partial<TrackedTask> = {}) =>
  ({ code, kind: "question", text: "Why?", agents: [], createdAt: 1, reports: [], ...over }) as TrackedTask;
const graph = (name: string, over: Partial<GraphSummary> = {}): GraphSummary => ({
  name,
  items: 12,
  backlog: 0,
  about: "",
  newest: "2026-11-24",
  timeline: [1, 0, 3, 5, 0, 0, 2, 1, 0, 0, 0, 0, 1, 0, 0, 4],
  ...over,
});
const gallery = (graphs: GraphSummary[], tasks: TrackedTask[] = []) =>
  renderToStaticMarkup(<GraphGallery graphs={graphs} roster={roster} tasks={tasks} onOpen={() => {}} />);

test("each graph is one small row with its name and row count, and no card details", () => {
  const html = gallery([
    graph("library", { about: "Papers on damped oscillators" }),
    graph("notes", { items: 1 }),
  ]);
  assert.match(html, /artefact-line-title">library</);
  assert.match(html, />12 rows</);
  assert.match(html, />1 row</);
  assert.equal(html.match(/class="artefact-line"/g)?.length, 2);
  // The about line, the picture and the hands live behind the row's menu, not on the row.
  assert.doesNotMatch(html, /Papers on damped oscillators|<rect|graph-card/);
  assert.doesNotMatch(html, /Settings|Add files…|Give to an agent/);
  assert.equal(html.match(/aria-label="\w+ actions"/g)?.length, 2);
});

test("a personal graph is tagged, and twelve graphs are twelve rows", () => {
  assert.match(
    gallery([graph("personal:mine")]),
    /artefact-line-title">mine<\/span><span class="graph-scope-tag">personal/,
  );
  const many = Array.from({ length: 12 }, (_, index) => graph(`graph-${index + 1}`));
  assert.equal(gallery(many).match(/class="artefact-line"/g)?.length, 12);
});

test("no graph at all says so", () => {
  assert.match(gallery([]), /No graph yet/);
});
