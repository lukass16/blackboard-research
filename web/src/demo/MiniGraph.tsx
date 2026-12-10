/**
 * The two claims and their nearest neighbours in the lab's library, small enough to sit in the reply.
 * The claim cards fly in, the neighbours arrive, then each link is drawn in its kind's line.
 */

import { motion } from "motion/react";
import { CONNECT, S } from "./a-lab/script";
import { enterFrom, useCue } from "./clock";

type MiniNode = { id: string; label: string; x: number; y: number; kind: "claim" | "paper" | "lab" };

const NODES: MiniNode[] = [
  { id: "c1", label: "C1", x: 130, y: 118, kind: "claim" },
  { id: "c2", label: "C2", x: 262, y: 118, kind: "claim" },
  { id: "xrdaa", label: "XRD-AutoAnalyzer", x: 44, y: 46, kind: "paper" },
  { id: "dara", label: "Dara", x: 150, y: 30, kind: "paper" },
  { id: "arrows", label: "ARROWS3", x: 40, y: 190, kind: "paper" },
  { id: "prx", label: "PRX Energy critique", x: 196, y: 204, kind: "paper" },
  { id: "gnome", label: "GNoME", x: 300, y: 34, kind: "paper" },
  { id: "h1", label: "Our hypothesis", x: 336, y: 196, kind: "lab" },
];

const EDGES: { from: string; to: string; kind: "support" | "conflict" | "qualify" | "depend" }[] = [
  { from: "c1", to: "xrdaa", kind: "depend" },
  { from: "dara", to: "c1", kind: "qualify" },
  { from: "arrows", to: "c1", kind: "support" },
  { from: "prx", to: "c1", kind: "conflict" },
  { from: "prx", to: "c2", kind: "conflict" },
  { from: "c2", to: "gnome", kind: "depend" },
  { from: "h1", to: "c2", kind: "depend" },
];

const at = (id: string) => NODES.find((node) => node.id === id) as MiniNode;

export function MiniGraph() {
  return (
    <svg
      className="bb-mini"
      viewBox="0 0 400 236"
      data-anchor="mini"
      role="img"
      aria-label="How C1 and C2 connect"
    >
      {NODES.filter((node) => node.kind === "claim").map((node) => (
        <rect
          key={node.id}
          data-mini-slot={node.id}
          x={node.x - 17}
          y={node.y - 17}
          width={34}
          height={34}
          fill="none"
        />
      ))}
      {EDGES.map((edge, index) => (
        <MiniEdge key={`${edge.from}-${edge.to}`} {...edge} at={CONNECT.edges + index * CONNECT.edgeStep} />
      ))}
      {NODES.map((node, index) => (
        <MiniNodeView
          key={node.id}
          node={node}
          at={
            node.kind === "claim"
              ? CONNECT.fly + 650
              : CONNECT.neighbors[Math.min(index - 2, 4)] + (index > 6 ? 200 : 0)
          }
        />
      ))}
    </svg>
  );
}

function MiniEdge({ from, to, kind, at: when }: { from: string; to: string; kind: string; at: number }) {
  const cue = useCue(S.connect, when);
  if (cue === "hidden") return null;
  const a = at(from);
  const b = at(to);
  return (
    <motion.path
      className={`bb-edge kind-${kind}`}
      initial={enterFrom(cue, { d: `M ${a.x} ${a.y} L ${a.x} ${a.y}`, opacity: 0 })}
      animate={{ d: `M ${a.x} ${a.y} L ${b.x} ${b.y}`, opacity: 1 }}
      transition={{ duration: 0.45, ease: "easeOut" }}
    />
  );
}

function MiniNodeView({ node, at: when }: { node: MiniNode; at: number }) {
  const cue = useCue(S.connect, when);
  if (cue === "hidden") return null;
  const claim = node.kind === "claim";
  return (
    <motion.g
      className={`bb-mini-node kind-${node.kind}`}
      data-mini={node.id}
      initial={enterFrom(cue, { opacity: 0, scale: 0.4 })}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ type: "spring", stiffness: 360, damping: 20 }}
      style={{ transformOrigin: `${node.x}px ${node.y}px` }}
    >
      <circle cx={node.x} cy={node.y} r={claim ? 17 : 7} />
      <text x={node.x} y={claim ? node.y + 5 : node.y - 13} textAnchor="middle">
        {node.label}
      </text>
    </motion.g>
  );
}
