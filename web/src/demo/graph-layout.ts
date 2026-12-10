/**
 * Where every node of the library sits under each lens. Papers and Timeline run a force layout to rest
 * once, with a seeded random source; Methods places rings. The same library always lands in the same place,
 * and a lens change is a tween between two fixed layouts.
 */

import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationNodeDatum,
} from "d3-force";
import { CLAIMS, claimLinks, METHOD_LABEL, type Method, PAPERS } from "./a-lab/knowledge";

export const WIDTH = 1400;
export const HEIGHT = 820;

export type Lens = "papers" | "methods" | "timeline";
export const LENSES: { id: Lens; label: string }[] = [
  { id: "papers", label: "Papers" },
  { id: "methods", label: "Methods" },
  { id: "timeline", label: "Timeline" },
];

export type GraphNode = {
  id: string;
  kind: "paper" | "claim";
  label: string;
  paper?: string;
  year: number;
  method?: Method;
};

export type GraphEdge = {
  id: string;
  kind: "support" | "conflict" | "qualify" | "depend" | "paper";
  source: string;
  target: string;
};

const yearOf = (paper: string | undefined) => PAPERS.find((row) => row.id === paper)?.year ?? 2025;

export const NODES: GraphNode[] = [
  ...PAPERS.map((row) => ({ id: row.id, kind: "paper" as const, label: row.meta.short, year: row.year })),
  ...CLAIMS.map((row) => ({
    id: row.id,
    kind: "claim" as const,
    label: row.title,
    paper: row.paper || undefined,
    year: yearOf(row.paper),
    method: row.meta.method,
  })),
];

export const EDGES: GraphEdge[] = [
  ...CLAIMS.filter((row) => row.paper).map((row) => ({
    id: `${row.id}-in-${row.paper}`,
    kind: "paper" as const,
    source: row.id,
    target: row.paper,
  })),
  ...claimLinks(),
];

export type Point = { x: number; y: number };

const CLUSTERS: Record<Method, Point> = {
  xrd: { x: 340, y: 330 },
  novelty: { x: 1000, y: 320 },
  stability: { x: 1180, y: 680 },
  planning: { x: 240, y: 690 },
  leakage: { x: 680, y: 680 },
};

export const CLUSTER_LABELS = (Object.keys(CLUSTERS) as Method[]).map((method) => ({
  method,
  label: METHOD_LABEL[method],
}));

type Sim = SimulationNodeDatum & GraphNode;

function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/** Scale and shift positions to fill the frame with a margin. */
function fit(nodes: Sim[], margin = 90): Map<string, Point> {
  const xs = nodes.map((node) => node.x ?? 0);
  const ys = nodes.map((node) => node.y ?? 0);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min(
    (WIDTH - margin * 2) / Math.max(1, x1 - x0),
    (HEIGHT - margin * 2) / Math.max(1, y1 - y0),
    1.6,
  );
  const dx = (WIDTH - (x1 - x0) * scale) / 2;
  const dy = (HEIGHT - (y1 - y0) * scale) / 2;
  return new Map(
    nodes.map((node) => [
      node.id,
      { x: ((node.x ?? 0) - x0) * scale + dx, y: ((node.y ?? 0) - y0) * scale + dy },
    ]),
  );
}

const groupOf = (node: GraphNode) => (node.kind === "paper" ? node.id : (node.paper ?? `own-${node.id}`));

/**
 * Papers lens: papers settle first, pulled together by the claims that link them; each claim then sits
 * beside its paper, turned toward what it links to, so links run between papers rather than through them.
 */
function papersLayout(): Map<string, Point> {
  const groups = [...new Set(NODES.map(groupOf))].map(
    (id) => ({ id }) as SimulationNodeDatum & { id: string },
  );
  const pairs = new Map<string, { source: string; target: string }>();
  for (const edge of EDGES) {
    if (edge.kind === "paper") continue;
    const a = groupOf(NODES.find((node) => node.id === edge.source) as GraphNode);
    const b = groupOf(NODES.find((node) => node.id === edge.target) as GraphNode);
    if (a !== b) pairs.set([a, b].sort().join("|"), { source: a, target: b });
  }
  const simulation = forceSimulation(groups)
    .randomSource(seeded(41))
    .force(
      "link",
      forceLink<(typeof groups)[number], { source: string; target: string }>([...pairs.values()])
        .id((group) => group.id)
        .distance(340)
        .strength(0.3),
    )
    .force("charge", forceManyBody().strength(-3200))
    .force("collide", forceCollide(150))
    .force("x", forceX(0).strength(0.04))
    .force("y", forceY(0).strength(0.12))
    .stop();
  for (let tick = 0; tick < 400; tick++) simulation.tick();
  const at = new Map(groups.map((group) => [group.id, { x: group.x ?? 0, y: group.y ?? 0 }]));

  const placed: Sim[] = [];
  for (const group of groups) {
    const center = at.get(group.id) as Point;
    const members = NODES.filter((node) => node.kind === "claim" && groupOf(node) === group.id);
    if (group.id.startsWith("own-")) {
      for (const node of members) placed.push({ ...node, x: center.x, y: center.y });
      continue;
    }
    placed.push({ ...(NODES.find((node) => node.id === group.id) as GraphNode), x: center.x, y: center.y });
    const angles = members
      .map((node) => {
        const others = EDGES.filter(
          (edge) => edge.kind !== "paper" && (edge.source === node.id || edge.target === node.id),
        ).map((edge) => {
          const other = NODES.find(
            (item) => item.id === (edge.source === node.id ? edge.target : edge.source),
          );
          return at.get(other ? groupOf(other) : "") ?? center;
        });
        const toward = others.length
          ? {
              x: others.reduce((sum, point) => sum + point.x, 0) / others.length - center.x,
              y: others.reduce((sum, point) => sum + point.y, 0) / others.length - center.y,
            }
          : { x: center.x, y: center.y };
        return { node, angle: Math.atan2(toward.y, toward.x) };
      })
      .sort((a, b) => a.angle - b.angle);
    // A-Lab's own claims are the subject, so they sit wider apart with room for their labels.
    const focus = group.id === "p-alab";
    const gap = focus ? 1.25 : 0.75;
    const radius = focus ? 170 : 92;
    for (let index = 1; index < angles.length; index++) {
      if (angles[index].angle - angles[index - 1].angle < gap)
        angles[index].angle = angles[index - 1].angle + gap;
    }
    for (const { node, angle } of angles) {
      placed.push({
        ...node,
        x: center.x + Math.cos(angle) * radius,
        y: center.y + Math.sin(angle) * radius,
      });
    }
  }
  return fit(placed, 110);
}

/** Methods lens: each method's claims on a ring around its label; a paper sits among its claims, faded. */
function methodsLayout(): Map<string, Point> {
  const positions = new Map<string, Point>();
  for (const method of Object.keys(CLUSTERS) as Method[]) {
    const members = NODES.filter((node) => node.kind === "claim" && node.method === method);
    const center = CLUSTERS[method];
    const radius = members.length <= 2 ? 64 : 60 + 24 * members.length;
    members.forEach((node, index) => {
      const angle = -Math.PI / 2 + (index * 2 * Math.PI) / members.length;
      positions.set(node.id, {
        x: center.x + Math.cos(angle) * radius,
        y: center.y + Math.sin(angle) * radius * 0.8,
      });
    });
  }
  for (const node of NODES.filter((item) => item.kind === "paper")) {
    const own = NODES.filter((item) => item.paper === node.id).map((item) => positions.get(item.id) as Point);
    positions.set(node.id, {
      x: own.reduce((sum, point) => sum + point.x, 0) / own.length,
      y: own.reduce((sum, point) => sum + point.y, 0) / own.length,
    });
  }
  return positions;
}

const yearX = (year: number) => 120 + ((year - 2020) / 6) * (WIDTH - 240);

/** Timeline lens: x is the year; a force spreads each year's nodes up and down and keeps claims near their paper. */
function timelineLayout(): Map<string, Point> {
  const nodes: Sim[] = NODES.map((node) => ({ ...node }));
  const links = EDGES.filter((edge) => edge.kind === "paper").map((edge) => ({ ...edge }));
  const simulation = forceSimulation(nodes)
    .randomSource(seeded(23))
    .force(
      "collide",
      forceCollide<Sim>((node) => (node.kind === "paper" ? 56 : 40)),
    )
    .force("x", forceX<Sim>((node) => yearX(node.year)).strength(0.25))
    .force("y", forceY<Sim>(HEIGHT / 2).strength(0.06))
    .force("charge", forceManyBody<Sim>().strength(-260))
    .force(
      "link",
      forceLink<Sim, (typeof links)[number]>(links)
        .id((node) => node.id)
        .distance(50)
        .strength(0.6),
    )
    .stop();
  for (let tick = 0; tick < 360; tick++) simulation.tick();
  return new Map(
    nodes.map((node) => [
      node.id,
      {
        x: Math.min(
          WIDTH - 130,
          yearX(node.year) + Math.max(-90, Math.min(90, (node.x ?? 0) - yearX(node.year))),
        ),
        y: Math.max(70, Math.min(HEIGHT - 70, node.y ?? 0)),
      },
    ]),
  );
}

export function layout(lens: Lens): { positions: Map<string, Point>; clusters: Map<Method, Point> } {
  if (lens === "methods")
    return { positions: methodsLayout(), clusters: new Map(Object.entries(CLUSTERS) as [Method, Point][]) };
  return { positions: lens === "papers" ? papersLayout() : timelineLayout(), clusters: new Map() };
}

export const YEARS = [2020, 2021, 2022, 2023, 2024, 2025, 2026].map((year) => ({ year, x: yearX(year) }));
