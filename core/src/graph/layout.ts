import type { Edge, GraphFile, Item } from "./types.js";

/**
 * Where the timeline view draws a built graph. Pure: the same graph always gives the same picture, in the
 * app and (later) in the static page. Time runs left to right, one lane per confirmed tag, and the
 * frontier sits at the right edge because it is the newest work nothing cites yet.
 */

// Layout units. One step per distinct date, one slot per stacked row, room on the left for lane labels.
const LEFT = 96;
const RIGHT = 48;
const STEP = 56;
const SLOT = 22;
const LANE_PAD = 26;
// Room above and below the lanes for the caption of a node in the first or last one.
const MARGIN = 28;
// The most a lane grows to fill a tall window, so a few rows never stretch into huge bands.
const MAX_LANE_GROWTH = 70;

// How hard each kind of link pulls its rows together in the network view: stronger kinds pull harder, so
// citation chains and shared-interface families cluster, and a similar topic barely pulls.
const PULL: Record<Edge["kind"], number> = { cites: 1, interface: 0.9, related: 0.35 };

export type TimelineNode = {
  id: string;
  title: string;
  x: number;
  y: number;
  color: string; // the lane tag's color, "" when untagged (the view draws it neutral)
  read: boolean; // filled when read, hollow when not
  frontier: boolean; // a white ring: nothing cites it yet
  tags: string[]; // confirmed tags, so the view can filter without the graph
};

export type TimelineEdge = {
  kind: Edge["kind"];
  from: string;
  to: string;
  d: string; // an SVG path from one node to the other
  concepts?: string[]; // names both rows share, so the picture can label the line
  interfaces?: string[];
};

/** The path plus the shared names, which the picked row's label reads. */
function drawnEdge(edge: Edge, d: string): TimelineEdge {
  return {
    kind: edge.kind,
    from: edge.from,
    to: edge.to,
    d,
    ...(edge.concepts?.length ? { concepts: edge.concepts } : {}),
    ...(edge.interfaces?.length ? { interfaces: edge.interfaces } : {}),
  };
}

export type TimelineLane = {
  tag?: string; // absent for the lane of untagged rows
  color: string;
  y: number; // top
  height: number;
};

export type Timeline = {
  width: number;
  height: number;
  lanes: TimelineLane[];
  nodes: TimelineNode[];
  edges: TimelineEdge[];
};

/** The row's date for time order: when the work appeared, else when it was added. */
const dateOf = (item: Item) => item.published ?? item.added;

/** One decimal is plenty for a screen, and keeps the path strings stable. */
const round = (value: number) => Math.round(value * 10) / 10;

/**
 * Lay the graph out. x is the rank of the row's date (rows with the same date share a column and stack),
 * y is the lane of its first tag, with one last lane for untagged rows. Every edge is drawn. A name shared
 * by more than a few rows makes no edge, so a shared interface stays readable. An entity name never makes an edge.
 * `aspect` is the window's height over its width: when the lanes would leave it empty, they grow to fill it.
 */
export function layoutTimeline(graph: GraphFile, aspect = 0): Timeline {
  const items = [...graph.items].sort((a, b) => a.id.localeCompare(b.id));
  const colors = new Map(graph.tags.map((tag) => [tag.name, tag.color]));

  // Columns: the rank of each distinct date, oldest first.
  const dates = [...new Set(items.map(dateOf))].sort();
  const column = new Map(dates.map((date, rank) => [date, rank]));

  // Lanes: the first tag of each row. Fuller lanes first, untagged last.
  const laneOf = (item: Item) => item.tags[0];
  const sizes = new Map<string | undefined, number>();
  for (const item of items) sizes.set(laneOf(item), (sizes.get(laneOf(item)) ?? 0) + 1);
  const order = [...sizes.keys()].sort(
    (a, b) =>
      Number(a === undefined) - Number(b === undefined) ||
      (sizes.get(b) ?? 0) - (sizes.get(a) ?? 0) ||
      String(a).localeCompare(String(b)),
  );

  // Rows that share a lane and a date stack, so the lane grows to fit its tallest stack.
  const slots = new Map<string, number>();
  const stack = new Map<string | undefined, number>();
  const slotOf = new Map<string, number>();
  for (const item of items) {
    const key = JSON.stringify([laneOf(item) ?? null, column.get(dateOf(item))]);
    const slot = slots.get(key) ?? 0;
    slots.set(key, slot + 1);
    slotOf.set(item.id, slot);
    stack.set(laneOf(item), Math.max(stack.get(laneOf(item)) ?? 0, slot + 1));
  }

  const width = LEFT + Math.max(dates.length - 1, 0) * STEP + RIGHT;
  const heights = order.map((tag) => 2 * LANE_PAD + ((stack.get(tag) ?? 1) - 1) * SLOT);
  const spare = aspect * width - (heights.reduce((sum, height) => sum + height, 0) + 2 * MARGIN);
  const growth = Math.min(Math.max(spare, 0) / Math.max(order.length, 1), MAX_LANE_GROWTH);

  let top = MARGIN;
  const lanes = new Map<string | undefined, TimelineLane>();
  for (const [index, tag] of order.entries()) {
    const height = (heights[index] as number) + growth;
    lanes.set(tag, { tag, color: (tag && colors.get(tag)) || "", y: top, height });
    top += height;
  }

  const frontier = new Set(graph.frontier);
  const nodes: TimelineNode[] = items.map((item) => {
    const lane = lanes.get(laneOf(item)) as TimelineLane;
    return {
      id: item.id,
      title: item.title,
      x: LEFT + (column.get(dateOf(item)) ?? 0) * STEP,
      // A stack is centered in its lane, which is the lane's top padding when the lane has not grown.
      y:
        lane.y +
        lane.height / 2 +
        ((slotOf.get(item.id) ?? 0) - ((stack.get(laneOf(item)) ?? 1) - 1) / 2) * SLOT,
      color: lane.color,
      read: item.read,
      frontier: frontier.has(item.id),
      tags: item.tags,
    };
  });

  const at = new Map(nodes.map((node) => [node.id, node]));
  const edges: TimelineEdge[] = [];
  for (const edge of graph.edges) {
    const { from, to } = edge;
    const a = at.get(from);
    const b = at.get(to);
    if (!a || !b) continue;
    // An S-curve that leaves and arrives horizontally, so it reads as time passing.
    const mid = round((a.x + b.x) / 2);
    edges.push(drawnEdge(edge, `M${a.x} ${a.y}C${mid} ${a.y} ${mid} ${b.y} ${b.x} ${b.y}`));
  }

  return {
    width,
    height: top + MARGIN,
    lanes: order.map((tag) => lanes.get(tag) as TimelineLane),
    nodes,
    edges,
  };
}

/**
 * The graph view: the same picture as the site's. A force layout where linked rows pull together, all rows
 * push apart, and a pull to the center keeps loose rows near. Seeded on a circle in id order, so the same
 * graph always gives the same picture. Returns the timeline's shape (no lanes), so one canvas draws both.
 */
export function layoutNetwork(graph: GraphFile, width = 960, height = 600): Timeline {
  const items = [...graph.items].sort((a, b) => a.id.localeCompare(b.id));
  const count = items.length;
  const index = new Map(items.map((item, i) => [item.id, i]));
  const x = items.map((_, i) => Math.cos((2 * Math.PI * i) / count) * width * 0.3);
  const y = items.map((_, i) => Math.sin((2 * Math.PI * i) / count) * height * 0.3);
  const ends = graph.edges.flatMap((edge) => {
    const [i, j] = [index.get(edge.from), index.get(edge.to)];
    return i === undefined || j === undefined ? [] : [{ ...edge, i, j, strength: PULL[edge.kind] }];
  });
  const k = Math.sqrt((width * height) / Math.max(count, 1)) * 0.55; // the rest distance between rows

  // Fruchterman-Reingold: each step moves a row along its net force, capped by a cooling "heat".
  for (let step = 0, heat = width / 10; step < 300; step++, heat *= 0.985) {
    // Gravity grows with distance, so it can outweigh repulsion for a row nothing links to.
    const fx = x.map((value, i) => (-value * Math.hypot(value, y[i] as number)) / k);
    const fy = y.map((value, i) => (-value * Math.hypot(x[i] as number, value)) / k);
    for (let i = 0; i < count; i++)
      for (let j = i + 1; j < count; j++) {
        const [dx, dy] = [(x[i] as number) - (x[j] as number), (y[i] as number) - (y[j] as number)];
        const push = (k * k) / Math.max(dx * dx + dy * dy, 0.01);
        fx[i] = (fx[i] as number) + dx * push;
        fy[i] = (fy[i] as number) + dy * push;
        fx[j] = (fx[j] as number) - dx * push;
        fy[j] = (fy[j] as number) - dy * push;
      }
    for (const { i, j, strength } of ends) {
      const [dx, dy] = [(x[i] as number) - (x[j] as number), (y[i] as number) - (y[j] as number)];
      const pull = (Math.hypot(dx, dy) / k) * strength;
      fx[i] = (fx[i] as number) - dx * pull;
      fy[i] = (fy[i] as number) - dy * pull;
      fx[j] = (fx[j] as number) + dx * pull;
      fy[j] = (fy[j] as number) + dy * pull;
    }
    for (let i = 0; i < count; i++) {
      const force = Math.max(Math.hypot(fx[i] as number, fy[i] as number), 0.01);
      x[i] = (x[i] as number) + ((fx[i] as number) / force) * Math.min(force, heat);
      y[i] = (y[i] as number) + ((fy[i] as number) / force) * Math.min(force, heat);
    }
  }

  // Pull a straggler in to 1.5x the median distance, so one loose row cannot squash the rest.
  const radius = x.map((value, i) => Math.hypot(value, y[i] as number));
  const reach = 1.5 * ([...radius].sort((a, b) => a - b)[count >> 1] ?? 0);
  for (let i = 0; i < count; i++) {
    const shrink = Math.min(1, reach / Math.max(radius[i] as number, 0.01));
    x[i] = (x[i] as number) * shrink;
    y[i] = (y[i] as number) * shrink;
  }

  // Fill the box on each axis, leaving room for node rings and captions.
  // Side room fits a node's title, which the view prints below it.
  const [padX, padY] = [Math.min(96, width / 5), 40];
  const [minX, minY, maxX, maxY] = [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)];
  const scaleX = (width - 2 * padX) / Math.max(maxX - minX, 1);
  const scaleY = (height - 2 * padY) / Math.max(maxY - minY, 1);
  const colors = new Map(graph.tags.map((tag) => [tag.name, tag.color]));
  const frontier = new Set(graph.frontier);
  const nodes: TimelineNode[] = items.map((item, i) => ({
    id: item.id,
    title: item.title,
    x: round(width / 2 + ((x[i] as number) - (minX + maxX) / 2) * scaleX),
    y: round(height / 2 + ((y[i] as number) - (minY + maxY) / 2) * scaleY),
    color: (item.tags[0] && colors.get(item.tags[0])) || "",
    read: item.read,
    frontier: frontier.has(item.id),
    tags: item.tags,
  }));
  const at = new Map(nodes.map((node) => [node.id, node]));
  const edges: TimelineEdge[] = ends.map((edge) => {
    const [a, b] = [at.get(edge.from) as TimelineNode, at.get(edge.to) as TimelineNode];
    return drawnEdge(edge, `M${a.x} ${a.y}L${b.x} ${b.y}`);
  });
  return { width, height, lanes: [], nodes, edges };
}
