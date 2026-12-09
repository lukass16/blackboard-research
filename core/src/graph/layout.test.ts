import assert from "node:assert/strict";
import { test } from "node:test";
import { buildGraph } from "./build.js";
import { layoutNetwork, layoutTimeline } from "./layout.js";
import type { GraphConfig, Item } from "./types.js";

const config: GraphConfig = {
  name: "demo",
  about: "",
  half_life_days: 365,
  wikilinks: false,
  tags: { biology: { color: "#2ee6a6", about: "" }, methods: { color: "#3d7bff", about: "" } },
  suggested: {},
  dismissed: [],
};

function row(id: string, over: Partial<Item> = {}): Item {
  return {
    id,
    list: "items",
    title: id.toUpperCase(),
    kind: "paper",
    links: [`https://example.com/${id}`],
    added: "2026-11-24",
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
    ...over,
  };
}

// a (old, biology) is cited by b (methods) and c (methods, same day as b); d is untagged and newest.
const rows = [
  row("a", { published: "2020-01-01", tags: ["biology"], read: true }),
  row("b", { published: "2022-01-01", tags: ["methods"], cites: ["a"] }),
  row("c", { published: "2022-01-01", tags: ["methods"], cites: ["a"], related: ["b"] }),
  row("d", { published: "2024-01-01", cites: ["b"] }),
];

test("a four-node graph lands at literal positions", () => {
  const timeline = layoutTimeline(buildGraph(config, rows));
  assert.deepEqual(
    timeline.nodes.map(({ id, x, y }) => ({ id, x, y })),
    [
      { id: "a", x: 96, y: 128 }, // biology lane (1 row) sits below the fuller methods lane
      { id: "b", x: 152, y: 54 }, // methods lane (2 rows) is first, below the 28-unit margin ...
      { id: "c", x: 152, y: 76 }, // ... and c stacks under b, since they share a date
      { id: "d", x: 208, y: 180 }, // the untagged lane is last
    ],
  );
  assert.deepEqual(
    timeline.lanes.map(({ tag, y, height }) => ({ tag, y, height })),
    [
      { tag: "methods", y: 28, height: 74 },
      { tag: "biology", y: 102, height: 52 },
      { tag: undefined, y: 154, height: 52 },
    ],
  );
  assert.equal(timeline.width, 96 + 2 * 56 + 48);
  assert.equal(timeline.height, 234);
});

test("a row carries its lane color, read mark and frontier ring", () => {
  const { nodes } = layoutTimeline(buildGraph(config, rows));
  const byId = Object.fromEntries(nodes.map((node) => [node.id, node]));
  assert.equal(byId.a.color, "#2ee6a6");
  assert.equal(byId.a.read, true);
  assert.equal(byId.d.color, "");
  // c and d are cited by nobody; a and b are cited.
  assert.deepEqual(
    nodes.filter((node) => node.frontier).map((node) => node.id),
    ["c", "d"],
  );
});

test("every kind of link becomes a path", () => {
  // a and d share only an entity, so they get no path. c and d share an interface.
  const withShares = rows.map((item) => ({
    ...item,
    ...(item.id === "a" || item.id === "d" ? { entities: ["X"] } : {}),
    ...(item.id === "c" || item.id === "d" ? { interfaces: ["Gym API"] } : {}),
  }));
  const { edges } = layoutTimeline(buildGraph(config, withShares));
  assert.deepEqual(
    edges.map(({ kind, from, to }) => `${kind} ${from}>${to}`),
    ["related b>c", "cites b>a", "cites c>a", "cites d>b", "interface c>d"],
  );
  assert.equal(edges[1].d, "M152 54C124 54 124 128 96 128");
  assert.equal(
    edges.some((edge) => edge.from === "a" && edge.to === "d"),
    false,
  );
});

test("the same graph gives the same layout, whatever the input order", () => {
  const graph = buildGraph(config, rows);
  assert.deepEqual(layoutTimeline(graph), layoutTimeline(graph));
  const shuffled = { ...graph, items: [...graph.items].reverse() };
  assert.deepEqual(layoutTimeline(shuffled), layoutTimeline(graph));
});

test("a tall window grows the lanes to fill it, and a very tall one stops at a cap", () => {
  const graph = buildGraph(config, rows);
  const base = layoutTimeline(graph);
  // Width is 256, so an aspect of 1.5 asks for 384 units against the 234 the lanes use.
  const tall = layoutTimeline(graph, 1.5);
  assert.equal(tall.height, 384);
  assert.deepEqual(
    tall.lanes.map(({ height }) => height),
    [124, 102, 102],
  );
  // A node sits in the middle of its lane, and the order of nodes is unchanged.
  assert.deepEqual(
    tall.nodes.map(({ id, y }) => [id, y]),
    [
      ["a", 203],
      ["b", 79],
      ["c", 101],
      ["d", 305],
    ],
  );
  assert.deepEqual(layoutTimeline(graph, 0.1), base);
  assert.equal(layoutTimeline(graph, 10).height, 234 + 3 * 70);
});

test("an empty graph has no nodes and a minimal frame", () => {
  const empty = layoutTimeline(buildGraph(config, []));
  assert.deepEqual(empty.nodes, []);
  assert.deepEqual(empty.lanes, []);
  assert.equal(empty.width, 144);
});

test("2,000 rows lay out in under 100 ms", () => {
  const many = Array.from({ length: 2000 }, (_, i) =>
    row(`r${i}`, {
      published: `20${10 + (i % 15)}-0${1 + (i % 9)}-15`,
      tags: i % 3 === 0 ? [] : [`t${i % 7}`],
      cites: i > 10 ? [`r${i % 10}`] : [],
    }),
  );
  const graph = buildGraph(config, many);
  const start = performance.now();
  const timeline = layoutTimeline(graph);
  const ms = performance.now() - start;
  assert.equal(timeline.nodes.length, 2000);
  assert.ok(ms < 100, `took ${ms.toFixed(0)} ms`);
});

test("a citation pulls its rows closer together than a similar topic", () => {
  const graph = buildGraph(config, [
    row("a", { cites: ["b"] }),
    row("b"),
    row("c", { related: ["d"] }),
    row("d"),
  ]);
  const net = layoutNetwork(graph, 800, 800);
  const at = Object.fromEntries(net.nodes.map((node) => [node.id, node]));
  const apart = (left: string, right: string) =>
    Math.hypot(at[left].x - at[right].x, at[left].y - at[right].y);
  assert.ok(apart("a", "b") < apart("c", "d"), `${apart("a", "b")} vs ${apart("c", "d")}`);
});

test("layoutNetwork places every row once, is stable, and keeps rows inside the box", () => {
  const graph = buildGraph(config, [
    row("a", { cites: ["b"] }),
    row("b", { related: ["c"] }),
    row("c"),
    row("d"),
  ]);
  const first = layoutNetwork(graph, 960, 600);
  assert.deepEqual(first, layoutNetwork(graph, 960, 600));
  assert.deepEqual(first.nodes.map((node) => node.id).sort(), ["a", "b", "c", "d"]);
  assert.equal(first.edges.length, 2);
  assert.equal(first.lanes.length, 0);
  for (const node of first.nodes) {
    assert.ok(node.x >= 0 && node.x <= 960 && node.y >= 0 && node.y <= 600);
  }
});
