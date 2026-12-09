import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutTimeline } from "@lilac/core/graph";
import type { GraphFile, Item } from "@lilac/core/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { cardView } from "./ChatGraph";
import { TimelineDrawing } from "./Timeline";

const row = (id: string, added: string): Item => ({
  id,
  list: "items",
  title: `Row ${id}`,
  kind: "paper",
  links: [],
  added,
  read: false,
  tags: [],
  suggested_tags: [],
  entities: [],
  interfaces: [],
  cites: [],
  related: [],
  note: "",
  body: "",
  overview: "",
  abstract: "",
  digest: "",
});
// Twelve dates, one row each: a wide timeline, like a graph that has grown.
const graph: GraphFile = {
  v: 1,
  name: "demo",
  tags: [],
  suggested: [],
  items: Array.from({ length: 12 }, (_, i) => row(`r${i}`, `2026-11-${String(i + 1).padStart(2, "0")}`)),
  edges: [],
  frontier: [],
};

test("the card zooms to the rows pointed at, inside the picture, and shows all when none are", () => {
  const timeline = layoutTimeline(graph);
  const whole = cardView(timeline, new Set());
  assert.deepEqual(whole, { x: 0, y: 0, w: timeline.width, h: timeline.height });

  const zoomed = cardView(timeline, new Set(["r3", "r4"]));
  assert.ok(zoomed.w < timeline.width / 2);
  assert.ok(zoomed.x >= 0 && zoomed.x + zoomed.w <= timeline.width);
  const [r3, r4] = ["r3", "r4"].map((id) => timeline.nodes.find((node) => node.id === id));
  assert.ok(r3 && r4 && zoomed.x <= r3.x && zoomed.x + zoomed.w >= r4.x);
});

test("rows pointed at are ringed and named, the rest dimmed", () => {
  const timeline = layoutTimeline(graph);
  const pointed = timeline.nodes.filter((node) => node.id === "r5");
  const html = renderToStaticMarkup(
    <svg role="img" aria-label="x">
      <TimelineDrawing
        timeline={timeline}
        shown={new Set(["r5"])}
        focus={new Set(["r5"])}
        labelled={pointed}
        nameAll={false}
        compact
      />
    </svg>,
  );
  assert.equal(html.match(/timeline-focus/g)?.length, 1);
  assert.equal(html.match(/opacity="0.15"/g)?.length, 11);
  assert.match(html, /<text[^>]*timeline-caption[^>]*>Row r5</);
  // A card has no room for lane names, and no node is a button inside the card's own button.
  assert.doesNotMatch(html, /timeline-lane-label|role="button"/);
});
