import { wrap } from "./graph-layout";

/**
 * Geometry for a top-to-bottom branch graph. Pure, no React: the view just draws it.
 * Leaves take one slot each, a parent sits over the middle of its children, and a smooth
 * curve runs from each parent down to each child (the same look as the research graph view).
 */

/** One node in a graph. `parent` is the key of the node it branches from. */
export type TreeSpec = {
  key: string;
  parent?: string;
  owner?: string; // the question (or other record) a click opens
  label: string; // short text drawn under the node (when captions are on)
  title: string; // full text, for the hover line and tooltip
  size: keyof typeof RADIUS;
  filled: boolean; // settled / working; open things stay outlines
  dashed?: boolean; // muted: abandoned or not yet real
  // Drawn instead of a wrapped label: the agent tree's type, then its one-line activity.
  caption?: string[];
  // How a run is going. The agent tree colors the mark from this.
  mark?: "running" | "done" | "failed";
};

/** Size tells the kind: large for the root and questions, medium for tasks and agents, small for findings. */
const RADIUS = { large: 8, medium: 5.5, small: 3.5 };

export type TreeNode = TreeSpec & { x: number; y: number; r: number; lines: string[] };
export type TreeEdge = { key: string; from: string; to: string; d: string };
export type TreeLayout = { width: number; height: number; nodes: TreeNode[]; edges: TreeEdge[] };

// A compact graph (sidebar) has no captions, so its slots and levels are tight.
const METRICS = {
  compact: { slot: 44, level: 56, pad: 22, top: 20 },
  full: { slot: 132, level: 118, pad: 40, top: 34 },
};
const LINE_HEIGHT = 13;

export function layoutTree(specs: TreeSpec[], captions = false): TreeLayout {
  const { slot, level, pad, top } = METRICS[captions ? "full" : "compact"];
  const children = new Map<string | undefined, TreeSpec[]>();
  for (const spec of specs) {
    const siblings = children.get(spec.parent) ?? [];
    siblings.push(spec);
    children.set(spec.parent, siblings);
  }

  const nodes = new Map<string, TreeNode>();
  let leaves = 0;
  // Place a subtree: leaves left to right, each parent over the middle of its children.
  const place = (spec: TreeSpec, depth: number): number => {
    const below = (children.get(spec.key) ?? []).map((child) => place(child, depth + 1));
    const x =
      below.length > 0 ? ((below[0] ?? 0) + (below.at(-1) ?? 0)) / 2 : pad + slot * leaves++ + slot / 2;
    nodes.set(spec.key, {
      ...spec,
      x,
      y: top + level * depth,
      r: RADIUS[spec.size],
      lines: spec.caption ?? (captions ? wrap(spec.label) : []),
    });
    return x;
  };
  for (const root of children.get(undefined) ?? []) place(root, 0);

  const edges = specs.flatMap((spec): TreeEdge[] => {
    const parent = spec.parent ? nodes.get(spec.parent) : undefined;
    const child = nodes.get(spec.key);
    if (!parent || !child) return [];
    // Leave from under the parent's caption, arrive at the top of the child.
    const y1 = parent.y + parent.r + (captions ? 8 + parent.lines.length * LINE_HEIGHT : 0);
    const y2 = child.y - child.r;
    const bend = (y1 + y2) / 2;
    return [
      {
        key: `${parent.key}>${child.key}`,
        from: parent.key,
        to: child.key,
        d: `M${parent.x} ${y1}C${parent.x} ${bend} ${child.x} ${bend} ${child.x} ${y2}`,
      },
    ];
  });

  const placed = [...nodes.values()];
  const deepest = Math.max(
    0,
    ...placed.map((node) => node.y + node.r + (captions ? 8 + node.lines.length * LINE_HEIGHT : 0)),
  );
  return { width: pad * 2 + slot * Math.max(leaves, 1), height: deepest + pad / 2, nodes: placed, edges };
}
