import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readMeta } from "@lilac/artefact-viewer";
import { replyToMcp } from "../research/mcp.js";
import { callWidgetTool, WIDGET_TOOLS } from "./mcp.js";
import {
  applyOps,
  createWidget,
  type Progress,
  progressStatus,
  type Table,
  WIDGET_KINDS,
  type Widget,
} from "./model.js";
import { widgetHandlers } from "./rpc.js";
import { openWidgets } from "./store.js";

const AT = "2026-12-01T10:00:00.000Z";
const columns = [{ label: "Model" }, { label: "Accuracy", type: "number" }, { label: "Done", type: "check" }];

const sweep = () =>
  createWidget(
    "table",
    { id: "sweep", title: "Sweep", by: "Numerics", at: AT },
    { columns, rows: [{ model: "ResNet", accuracy: 0.88 }] },
  ) as Table;

async function scratch() {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-widgets-"));
  const changed: Widget[] = [];
  const widgets = openWidgets({ root }, (widget) => changed.push(widget));
  const posted: unknown[][] = [];
  const handlers = widgetHandlers(widgets, (...args) => posted.push(args));
  return { root, widgets, handlers, posted, changed, clean: () => rm(root, { recursive: true }) };
}

test("a table is made from columns and rows, and cells take the shape of their column", () => {
  const table = sweep();
  assert.equal(table.kind, "table");
  assert.deepEqual(
    table.columns.map((column) => [column.id, column.type]),
    [
      ["model", "text"],
      ["accuracy", "number"],
      ["done", "check"],
    ],
  );
  assert.deepEqual(table.rows, [{ id: "r1", cells: { model: "ResNet", accuracy: 0.88, done: null } }]);

  const more = applyOps(
    table,
    [{ op: "add_rows", rows: [{ model: "ViT", accuracy: "0.91", done: true }] }],
    "Numerics",
    AT,
  );
  assert.deepEqual(more.rows[1], { id: "r2", cells: { model: "ViT", accuracy: 0.91, done: true } });
  assert.equal(more.rev, 2);
});

test("ops are applied together or not at all, and a bad op says what is valid", () => {
  const table = sweep();
  const edited = applyOps(
    table,
    [
      { op: "set_cell", row: "r1", column: "accuracy", value: 0.9 },
      { op: "add_column", column: { label: "Latency", type: "number" } },
      { op: "title", title: "Sweep v2" },
    ],
    "you",
    AT,
  );
  assert.equal(edited.title, "Sweep v2");
  assert.deepEqual(edited.columns.at(-1), { id: "latency", label: "Latency", type: "number" });
  assert.deepEqual(
    edited.log.slice(1).map((entry) => entry.text),
    ['Accuracy of "ResNet": 0.88 to 0.9', "Added column Latency", "Renamed to Sweep v2"],
  );
  assert.equal(edited.updatedBy, "you");

  const bad = [
    { op: "set_cell", row: "r1", column: "accuracy", value: 1 },
    { op: "set_cell", row: "r9", column: "model", value: "x" },
  ];
  assert.throws(() => applyOps(table, bad, "you", AT), /No row "r9". Rows: r1\./);
  assert.equal(table.rows[0]?.cells.accuracy, 0.88);
  assert.throws(
    () => applyOps(table, [{ op: "set_cell", row: "r1", column: "accuracy", value: "high" }], "a", AT),
    /holds numbers/,
  );
  assert.throws(
    () => applyOps(table, [{ op: "add_rows", rows: [{ nope: 1 }] }], "a", AT),
    /Unknown column nope. Columns: model, accuracy, done/,
  );
  assert.throws(() => applyOps(table, [{ op: "sort" }], "a", AT), /Unknown table op "sort"/);
  assert.throws(() => applyOps(table, [], "a", AT), /at least one op/);
});

test("asking for the same widget twice gives one, and edits made together both land", async () => {
  const { widgets, root, changed, clean } = await scratch();
  const first = await widgets.create("Numerics", "table", "Sweep results", { columns });
  assert.equal(first.widget.id, "sweep-results");
  const again = await widgets.create("Numerics", "table", "Sweep results", { columns }, "sweep-results");
  assert.equal(again.created, false);
  assert.equal(
    (await widgets.create("Numerics", "table", "Sweep results", { columns })).widget.id,
    "sweep-results-2",
  );
  await assert.rejects(
    widgets.create("Numerics", "progress", "x", {}, "sweep-results"),
    /already exists as a table/,
  );

  await Promise.all([
    widgets.apply("sweep-results", [{ op: "add_rows", rows: [{ model: "A" }] }], "Numerics"),
    widgets.apply("sweep-results", [{ op: "add_rows", rows: [{ model: "B" }] }], "you"),
  ]);
  const stored = await widgets.read("sweep-results");
  assert.deepEqual(stored.kind === "table" && stored.rows.map((row) => row.cells.model), ["A", "B"]);
  assert.equal(stored.rev, 3);
  assert.deepEqual((await widgets.list()).map((widget) => widget.id).sort(), [
    "sweep-results",
    "sweep-results-2",
  ]);
  // Hidden JSON, one file per widget, and every write is announced with the whole widget.
  assert.deepEqual((await readdir(path.join(root, ".lilac/widgets"))).sort(), [
    "sweep-results-2.json",
    "sweep-results.json",
  ]);
  assert.deepEqual(
    JSON.parse(await readFile(path.join(root, ".lilac/widgets/sweep-results.json"), "utf8")),
    stored,
  );
  assert.deepEqual(
    changed.map((widget) => [widget.id, widget.rev]),
    [
      ["sweep-results", 1],
      ["sweep-results-2", 1],
      ["sweep-results", 2],
      ["sweep-results", 3],
    ],
  );
  await assert.rejects(widgets.read("missing"), /No widget "missing"/);
  await clean();
});

test("an agent makes, shows, updates and reads a widget through its tools", async () => {
  const { handlers, posted, clean } = await scratch();
  const call = async (method: string, params: unknown) =>
    (handlers as Record<string, (params: unknown) => Promise<unknown>>)[method]?.(params);
  const tool = (name: string, args: Record<string, unknown>) => callWidgetTool(name, args, call, "Numerics");

  assert.equal(await callWidgetTool("map_graph", {}, call, "Numerics"), undefined);
  await assert.rejects(callWidgetTool("list_widgets", {}, call), /only for channel members/);
  assert.equal(await tool("list_widgets", {}), "No widgets yet.");

  const made = await tool("create_widget", {
    kind: "table",
    title: "Results",
    data: { columns, rows: [{ model: "ResNet" }] },
  });
  assert.match(
    made ?? "",
    /^Created and shown in the chat\.\ntable results, "Results", 1 rows\nid \| model \(text\) \| accuracy \(number\)/,
  );
  assert.deepEqual(posted, [["Numerics", "Results", "results"]]);

  const reused = await tool("create_widget", {
    kind: "table",
    title: "Results",
    id: "results",
    data: { columns },
  });
  assert.match(reused ?? "", /^Already exists, reused \(nothing changed\)\. Use show_widget/);
  assert.equal(posted.length, 1);

  const updated = await tool("update_widget", {
    id: "results",
    ops: [{ op: "set_cell", row: "r1", column: "accuracy", value: 0.9 }],
  });
  assert.match(updated ?? "", /r1 \| ResNet \| 0.9 \| empty/);
  assert.equal(posted.length, 1);

  await tool("show_widget", { id: "results", note: "Again" });
  assert.deepEqual(posted.at(-1), ["Numerics", "Again", "results"]);
  assert.equal(posted.length, 2);
  assert.match((await tool("list_widgets", {})) ?? "", /^results \(table\) "Results", changed by Numerics$/);

  // The app's calls: read the widget, and send a person's edit as ops.
  const edited = await handlers["widgets/apply"]({
    id: "results",
    ops: [{ op: "set_cell", row: "r1", column: "done", value: true }],
  });
  assert.equal(edited.updatedBy, "you");
  assert.equal(edited.kind === "table" && edited.rows[0]?.cells.done, true);
  assert.equal((await handlers["widgets/read"]({ id: "results" })).rev, edited.rev);
  await clean();
});

test("every agent gets the widget tools, listed after the skill tools", async () => {
  const reply = await replyToMcp({ jsonrpc: "2.0", id: 1, method: "tools/list" }, async () => [], "Numerics");
  const names = (reply as { result: { tools: { name: string }[] } }).result.tools.map((tool) => tool.name);
  assert.deepEqual(
    names.filter((name) => WIDGET_TOOLS.some((tool) => tool.name === name)),
    ["list_widgets", "create_widget", "update_widget", "show_widget"],
  );
});

test("the table skill's own examples work", async () => {
  const skill = await readFile(path.join(import.meta.dirname, "../../skills/widget-table/SKILL.md"), "utf8");
  const [data, ops] = [...skill.matchAll(/```json\n([\s\S]*?)```/g)].map((block) =>
    JSON.parse(block[1] ?? ""),
  );
  const table = createWidget("table", { id: "demo", title: "Demo", by: "Numerics", at: AT }, data);
  const edited = applyOps(table, ops, "Numerics", AT);
  assert.deepEqual(edited.kind === "table" && edited.rows.map((row) => row.cells.accuracy), [0.9, 0.91]);
});

const run = () =>
  createWidget(
    "progress",
    { id: "train", title: "Training run", by: "Numerics", at: AT },
    { stages: ["Collect data", "Train", "Evaluate"] },
  );

test("progress starts on its first stage, and its status follows the stages with no percent", () => {
  const progress = run();
  assert.deepEqual(progress.kind === "progress" && progress.stages.map((stage) => [stage.id, stage.state]), [
    ["s1", "active"],
    ["s2", "todo"],
    ["s3", "todo"],
  ]);
  assert.deepEqual(progressStatus(progress as Progress), {
    status: "active",
    current: (progress as Progress).stages[0],
    done: 0,
  });

  const moved = applyOps(
    progress as Progress,
    [
      { op: "stage", stage: "collect data", state: "done" },
      { op: "stage", stage: "s2", state: "active" },
      { op: "update", text: "Training on 4,000 rows." },
    ],
    "Numerics",
    AT,
  );
  assert.deepEqual(
    moved.log.slice(1).map((entry) => entry.text),
    ["Collect data: done", "Train: active", "Training on 4,000 rows."],
  );
  assert.equal(progressStatus(moved).current?.label, "Train");

  const finished = applyOps(
    moved,
    [
      { op: "stage", stage: "Train", state: "done" },
      { op: "stage", stage: "Evaluate", state: "done" },
    ],
    "Numerics",
    AT,
  );
  assert.deepEqual(
    [progressStatus(finished).status, progressStatus(finished).current],
    ["complete", undefined],
  );

  const stopped = applyOps(moved, [{ op: "stage", stage: "Train", state: "todo" }], "Numerics", AT);
  assert.equal(progressStatus(stopped).status, "idle");
  assert.equal(progressStatus(stopped).current?.label, "Train");
});

test("a stage can be added after another, and a bad op names the stages", () => {
  const progress = run() as Progress;
  const more = applyOps(progress, [{ op: "add_stage", label: "Write up", after: "Train" }], "Numerics", AT);
  assert.deepEqual(
    more.stages.map((stage) => stage.label),
    ["Collect data", "Train", "Write up", "Evaluate"],
  );
  assert.equal(more.stages[2]?.id, "s4");
  assert.throws(
    () => applyOps(progress, [{ op: "stage", stage: "Ship", state: "done" }], "a", AT),
    /No stage "Ship". Stages: s1 Collect data, s2 Train, s3 Evaluate\./,
  );
  assert.throws(
    () => applyOps(progress, [{ op: "stage", stage: "s1", state: "half" }], "a", AT),
    /one of todo, active, done/,
  );
  assert.throws(() => applyOps(progress, [{ op: "update", text: " " }], "a", AT), /line of news/);
  assert.throws(
    () => createWidget("progress", { id: "x", title: "X", by: "a", at: AT }, { stages: [] }),
    /needs `data.stages`/,
  );
});

test("an agent sees stage ids in a progress widget's text", async () => {
  const { widgets, clean } = await scratch();
  const { widget } = await widgets.create("Numerics", "progress", "Training run", {
    stages: ["Collect data", "Train"],
  });
  assert.match(
    WIDGET_KINDS.progress.describe(widget as Progress),
    /^progress training-run, "Training run", active, now Collect data, 0 of 2 stages done\ns1 \| Collect data \| active\ns2 \| Train \| todo$/,
  );
  await clean();
});

test("the skills' own examples work", async () => {
  const progress = await readFile(
    path.join(import.meta.dirname, "../../skills/widget-progress/SKILL.md"),
    "utf8",
  );
  const [data, ops] = [...progress.matchAll(/```json\n([\s\S]*?)```/g)].map((block) =>
    JSON.parse(block[1] ?? ""),
  );
  const widget = createWidget(
    "progress",
    { id: "demo", title: "Demo", by: "Numerics", at: AT },
    data,
  ) as Progress;
  const edited = applyOps(widget, ops, "Numerics", AT);
  assert.deepEqual(
    edited.stages.map((stage) => stage.state),
    ["done", "active", "todo"],
  );
});

test("a text cell holds several sentences, up to a limit", () => {
  const long = "A sentence about the finding. ".repeat(10).trim();
  const table = sweep();
  const edited = applyOps(table, [{ op: "set_cell", row: "r1", column: "model", value: long }], "a", AT);
  assert.equal(edited.rows[0]?.cells.model, long);
  assert.throws(
    () => applyOps(table, [{ op: "set_cell", row: "r1", column: "model", value: "x".repeat(2001) }], "a", AT),
    /at most 2000 characters/,
  );
});

test("a person saves a widget as an artefact, and saving again updates the same file", async () => {
  const { widgets, handlers, root, changed, clean } = await scratch();
  await widgets.create("Numerics", "table", "Sweep results", { columns, rows: [{ model: "<b>ResNet</b>" }] });
  const saved = await handlers["widgets/save"]({ id: "sweep-results" });
  assert.deepEqual(saved.saved, { path: path.join("artefacts", "sweep-results.html"), rev: 1 });
  assert.equal(changed.at(-1)?.saved?.rev, 1);
  const html = await readFile(path.join(root, "artefacts", "sweep-results.html"), "utf8");
  assert.match(html, /<td>&lt;b&gt;ResNet&lt;\/b&gt;<\/td>/);
  assert.deepEqual(readMeta(html, "x").type, "view");

  // The widget moves on; the artefact stays a snapshot until it is updated.
  const edited = await widgets.apply("sweep-results", [{ op: "add_rows", rows: [{ model: "ViT" }] }], "you");
  assert.equal(edited.saved?.rev, 1);
  assert.equal(edited.rev, 2);
  assert.doesNotMatch(await readFile(path.join(root, "artefacts", "sweep-results.html"), "utf8"), /ViT/);
  const updated = await handlers["widgets/save"]({ id: "sweep-results" });
  assert.deepEqual(updated.saved, { path: path.join("artefacts", "sweep-results.html"), rev: 2 });
  assert.match(await readFile(path.join(root, "artefacts", "sweep-results.html"), "utf8"), /ViT/);

  // A file that is not the widget's own is never replaced.
  await writeFile(path.join(root, "artefacts", "other.html"), "mine");
  await widgets.create("Numerics", "progress", "Other", { stages: ["A"] });
  const other = await handlers["widgets/save"]({ id: "other" });
  assert.equal(other.saved?.path, path.join("artefacts", "other-2.html"));
  assert.equal(await readFile(path.join(root, "artefacts", "other.html"), "utf8"), "mine");
  await clean();
});

test("saving is the person's alone: no agent tool reaches it", () => {
  assert.equal(
    WIDGET_TOOLS.some((tool) => /save/.test(tool.name)),
    false,
  );
});
