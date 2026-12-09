import assert from "node:assert/strict";
import { test } from "node:test";
import { applyOps, createWidget, type Progress, type Table } from "@lilac/core/widgets";
import { renderToStaticMarkup } from "react-dom/server";
import { buildTranscript } from "../workspace/transcript";
import { ProgressDetail, ProgressWidget } from "./ProgressWidget";
import { TableWidget } from "./TableWidget";
import { nextSort, sortRows } from "./table-sort";
import { needsRoom } from "./WidgetBody";
import { WidgetSave } from "./WidgetSave";

const AT = "2026-12-01T10:00:00.000Z";
const widget = createWidget(
  "table",
  { id: "sweep", title: "Sweep", by: "Numerics", at: AT },
  {
    columns: [{ label: "Model" }, { label: "Accuracy", type: "number" }, { label: "Done", type: "check" }],
    rows: [
      { model: "ViT", accuracy: 0.91 },
      { model: "ResNet", accuracy: 0.88, done: true },
      { model: "m10", accuracy: 0.5 },
      { model: "m9" },
    ],
  },
) as Table;
const [model, accuracy, done] = widget.columns;
const order = (column: typeof model, dir?: "asc" | "desc") =>
  sortRows(widget.rows, column, dir).map((row) => row.cells.model);

test("a header click cycles ascending, descending, and the table's own order", () => {
  const asc = nextSort(undefined, "model");
  assert.deepEqual(asc, { column: "model", dir: "asc" });
  const desc = nextSort(asc, "model");
  assert.deepEqual(desc, { column: "model", dir: "desc" });
  assert.equal(nextSort(desc, "model"), undefined);
  assert.deepEqual(nextSort(desc, "accuracy"), { column: "accuracy", dir: "asc" });
});

test("rows sort by what the column holds, with empty cells always last", () => {
  assert.deepEqual(order(model), ["m9", "m10", "ResNet", "ViT"]);
  assert.deepEqual(order(accuracy), ["m10", "ResNet", "ViT", "m9"]);
  assert.deepEqual(order(accuracy, "desc"), ["ViT", "ResNet", "m10", "m9"]);
  assert.deepEqual(order(done, "desc").slice(0, 1), ["ResNet"]);
  assert.deepEqual(sortRows(widget.rows, undefined), widget.rows);
  assert.equal(widget.rows[0]?.cells.model, "ViT");
});

test("the table shows its title, rows, header buttons and an add row", async () => {
  const html = renderToStaticMarkup(<TableWidget table={widget} apply={async () => undefined} />);
  assert.match(html, /widget-title">Sweep</);
  assert.equal(html.match(/<th[^>]*aria-sort="none"/g)?.length, 3);
  assert.match(html, /<button[^>]*widget-cell[^>]*>ViT</);
  assert.match(html, /<input type="checkbox"[^>]*checked=""/);
  assert.match(html, /Add row/);
});

test("in the chat the table shows a few rows and offers the rest in place", () => {
  const html = renderToStaticMarkup(<TableWidget table={widget} apply={async () => undefined} limit={2} />);
  assert.equal(html.match(/widget-cell/g)?.length, 2 * 2);
  assert.match(html, /Show all 4 rows/);
  assert.doesNotMatch(html, /artefact|History/);
});

test("the card says who changed the widget last, and when", () => {
  const html = renderToStaticMarkup(<TableWidget table={widget} apply={async () => undefined} />);
  assert.match(html, /Updated by Numerics · /);
});

test("a widget shown twice has one live card, the newest, and the older line links to it", () => {
  const line = (id: string, widgetId?: string) => ({
    id,
    from: "Numerics",
    to: "you",
    kind: "say" as const,
    text: id,
    time: 1,
    widget: widgetId ? { id: widgetId } : undefined,
  });
  const items = buildTranscript({
    messages: [line("a", "sweep"), line("b", "other"), line("c", "sweep")],
    members: [],
    turns: [],
    queue: {},
    working: [],
    notices: [],
    waiting: [],
  });
  const cards = items.flatMap((item) => (item.kind === "agent" && item.widget ? [item.widget] : []));
  assert.deepEqual(cards, [
    { id: "sweep", live: false },
    { id: "other", live: true },
    { id: "sweep", live: true },
  ]);
});

const run = createWidget(
  "progress",
  { id: "train", title: "Training run", by: "Numerics", at: AT },
  { stages: ["Collect data", "Train", "Evaluate"] },
) as Progress;

test("the progress bar names the stage in hand on hover, and shows no number", () => {
  const html = renderToStaticMarkup(<ProgressWidget progress={run} />);
  assert.match(html, /<span class="progress-tip" role="tooltip"[^>]*>Collect data</);
  assert.match(html, /aria-label="Progress: Collect data"/);
  assert.equal(html.match(/progress-segment/g)?.length, 3);
  assert.match(html, /widget-state">Working<\/span> · Updated by Numerics/);
  assert.doesNotMatch(html, /%</);
  // The detail is folded away until a click.
  assert.doesNotMatch(html, /Recent updates/);
});

test("the opened detail lists every stage and the latest updates", () => {
  const moved = applyOps(
    run,
    [
      { op: "stage", stage: "Collect data", state: "done" },
      { op: "stage", stage: "Train", state: "active" },
      { op: "update", text: "Training on 4,000 rows." },
    ],
    "Numerics",
    AT,
  );
  const html = renderToStaticMarkup(<ProgressDetail progress={moved} />);
  assert.equal(html.match(/class="progress-stage"/g)?.length, 3);
  assert.match(html, /Training on 4,000 rows\./);
});

test("a finished bar reads as done and names no stage", () => {
  const finished = applyOps(
    run,
    run.stages.map((stage) => ({ op: "stage", stage: stage.id, state: "done" })),
    "Numerics",
    AT,
  );
  const html = renderToStaticMarkup(<ProgressWidget progress={finished} />);
  assert.match(html, /data-status="complete"/);
  assert.match(html, /aria-label="Progress: done"/);
  assert.match(html, /widget-state">Done<\/span> · Updated by Numerics/);
});

test("a table with prose in a cell asks for a wider card, and short cells do not", () => {
  assert.equal(needsRoom(widget), false);
  const prose = applyOps(
    widget,
    [
      {
        op: "set_cell",
        row: "r1",
        column: "model",
        value: "A longer finding that runs well past one short line of text.",
      },
    ],
    "Numerics",
    AT,
  );
  assert.equal(needsRoom(prose), true);
});

test("a card offers Save, then links to the artefact and offers Update once the widget moves on", () => {
  const bar = (saved?: { path: string; rev: number }) =>
    renderToStaticMarkup(
      <WidgetSave widget={{ ...widget, rev: 3, saved }} onSave={() => {}} onOpen={() => {}} />,
    );
  const fresh = bar();
  assert.match(fresh, />Save as artefact</);
  assert.doesNotMatch(fresh, /data-saved/);
  const current = bar({ path: "artefacts/sweep.html", rev: 3 });
  assert.match(current, />Saved · See artefact</);
  assert.doesNotMatch(current, /Update artefact|Save as artefact/);
  const stale = bar({ path: "artefacts/sweep.html", rev: 2 });
  assert.match(stale, />Saved · See artefact</);
  assert.match(stale, />Update artefact</);
});
