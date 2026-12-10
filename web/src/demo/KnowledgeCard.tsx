/**
 * A preview of the lab library around A-Lab, small enough to sit in a reply. It builds as it arrives: the
 * neighbours, then C1 and C2 landing among them, then each link in turn, then the 2026 correction, whose word
 * runs through C2 to the lab's hypothesis. The full graph is one click away, and a node opens it at that node.
 * A claim the reader edited wears a ring, and their note joins the graph as a node of its own.
 */

import { motion, useReducedMotion } from "motion/react";
import { CLAIMS, claimLinks, type LinkKind, PAPERS } from "./a-lab/knowledge";
import { useOpenGraph } from "./LibraryWindow";
import { useEdits } from "./yours";

type Node = {
  id: string;
  label: string;
  x: number;
  y: number;
  kind: "claim" | "paper" | "lab";
  tone?: string;
  /** The library rows this node stands for. */
  rows: string[];
  /** The same node in the full graph. */
  full: string;
  arrives?: "correction";
};

const NODES: Node[] = [
  { id: "c1", label: "C1", x: 136, y: 112, kind: "claim", tone: "partial", rows: ["c1"], full: "c1" },
  { id: "c2", label: "C2", x: 264, y: 112, kind: "claim", tone: "fail", rows: ["c2"], full: "c2" },
  { id: "xrd", label: "XRD-AutoAnalyzer", x: 52, y: 40, kind: "paper", rows: ["xrd-model"], full: "p-xrdaa" },
  { id: "dara", label: "Dara", x: 168, y: 28, kind: "paper", rows: ["dara-multi"], full: "p-dara" },
  { id: "arrows", label: "ARROWS3", x: 44, y: 180, kind: "paper", rows: ["arrows-fewer"], full: "p-arrows" },
  {
    id: "prx",
    label: "PRX Energy critique",
    x: 200,
    y: 196,
    kind: "paper",
    rows: ["prx-disorder", "prx-novel"],
    full: "p-prx",
  },
  { id: "gnome", label: "GNoME", x: 334, y: 36, kind: "paper", rows: ["gnome-2m"], full: "p-gnome" },
  { id: "h1", label: "Our hypothesis", x: 350, y: 184, kind: "lab", rows: ["h1"], full: "h1" },
  {
    id: "corr",
    label: "2026 correction",
    x: 238,
    y: 52,
    kind: "paper",
    rows: ["corr-36", "corr-novel", "corr-leak"],
    arrives: "correction",
    full: "p-correction",
  },
];

const nodeOf = (row: string) => NODES.find((node) => node.rows.includes(row));

type Edge = { id: string; from: string; to: string; kind: LinkKind; correction: boolean };

/** The library's links that touch C1 or C2, one per pair of nodes and kind, in the order they light. */
const EDGES: Edge[] = (() => {
  const seen = new Set<string>();
  const edges: Edge[] = [];
  for (const link of claimLinks()) {
    const from = nodeOf(link.source);
    const to = nodeOf(link.target);
    if (!from || !to || from === to) continue;
    if (![from.id, to.id].some((id) => id === "c1" || id === "c2")) continue;
    const id = `${from.id}-${link.kind}-${to.id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    edges.push({ id, from: from.id, to: to.id, kind: link.kind, correction: from.arrives === "correction" });
  }
  return edges.sort((a, b) => Number(a.correction) - Number(b.correction));
})();

/** When each part arrives, in seconds from the card's first frame. */
const AT = {
  neighbours: 0,
  neighbourStep: 0.07,
  claims: 0.5,
  links: 0.95,
  linkStep: 0.26,
  correction: 0.95 + EDGES.filter((edge) => !edge.correction).length * 0.26 + 0.25,
};
const CORRECTION_LINKS = AT.correction + 0.35;
const PULSE = CORRECTION_LINKS + EDGES.filter((edge) => edge.correction).length * 0.26 + 0.3;
const AT_RISK = PULSE + 0.9;

const LEGEND: { kind: LinkKind; label: string; verb: string }[] = [
  { kind: "support", label: "Supports", verb: "supports" },
  { kind: "conflict", label: "Conflicts", verb: "conflicts with" },
  { kind: "qualify", label: "Qualifies", verb: "qualifies" },
  { kind: "depend", label: "Depends on", verb: "depends on" },
];
const verbOf = (kind: LinkKind) => LEGEND.find((item) => item.kind === kind)?.verb ?? "";

/** Where each claim's note sits: beside it, clear of the other links. */
const NOTE_AT: Record<string, { x: number; y: number }> = { c1: { x: 76, y: 112 }, c2: { x: 324, y: 112 } };

export function KnowledgeCard({ uid }: { uid: string }) {
  const reduced = useReducedMotion() ?? false;
  const { reads } = useEdits();
  const open = useOpenGraph();
  const notes = Object.entries(NOTE_AT).flatMap(([claim, spot]) => {
    const note = reads[claim]?.note;
    return note ? [{ node: { id: `note-${claim}`, label: "Your note", ...spot }, claim, note }] : [];
  });
  const at = (id: string) =>
    NODES.find((node) => node.id === id) ?? notes.find((item) => item.node.id === id)?.node;
  // Moments only play once: an instant card (reduced motion) starts at its last frame.
  const when = (delay: number) => (reduced ? { duration: 0 } : { delay, duration: 0.35 });
  const linkOrder = (edge: Edge) =>
    edge.correction
      ? CORRECTION_LINKS + EDGES.filter((item) => item.correction).indexOf(edge) * AT.linkStep
      : AT.links + EDGES.filter((item) => !item.correction).indexOf(edge) * AT.linkStep;
  const corrC2 = { a: at("corr"), b: at("c2"), c: at("h1") };
  return (
    <figure className="bb-graph-card">
      <div className="bb-graph-head">
        <p className="bb-graph-kicker">
          Lab library · {PAPERS.length} papers · {CLAIMS.length} claims
        </p>
        <button type="button" className="bb-graph-open" onClick={() => open()}>
          Open full graph
        </button>
      </div>
      <svg className="bb-mini" viewBox="0 0 400 236" role="img" aria-label="How C1 and C2 connect">
        {EDGES.map((edge) => {
          const a = at(edge.from);
          const b = at(edge.to);
          if (!a || !b) return null;
          const d = `M ${a.x} ${a.y} L ${b.x} ${b.y}`;
          const mask = `${uid}-draw-${edge.id}`;
          // Drawing in animates the stroke dash, so it runs on a mask and the edge keeps its dash pattern.
          return (
            <g key={edge.id}>
              <mask id={mask} maskUnits="userSpaceOnUse">
                <motion.path
                  d={d}
                  stroke="white"
                  strokeWidth={6}
                  strokeLinecap="round"
                  fill="none"
                  initial={reduced ? false : { pathLength: 0, opacity: 0 }}
                  animate={{ pathLength: 1, opacity: 1 }}
                  transition={reduced ? { duration: 0 } : { delay: linkOrder(edge), duration: 0.45 }}
                />
              </mask>
              <path className={`bb-edge kind-${edge.kind}`} d={d} mask={`url(#${mask})`}>
                <title>{`${a.label} ${verbOf(edge.kind)} ${b.label}`}</title>
              </path>
            </g>
          );
        })}
        {notes.map((item) => {
          const b = at(item.claim);
          return b ? (
            <path
              key={item.node.id}
              className="bb-edge kind-qualify"
              d={`M ${item.node.x} ${item.node.y} L ${b.x} ${b.y}`}
            />
          ) : null;
        })}
        {!reduced && corrC2.a && corrC2.b && corrC2.c ? (
          <motion.circle
            className="bb-pulse"
            r={4}
            initial={{ opacity: 0, cx: corrC2.a.x, cy: corrC2.a.y }}
            animate={{
              opacity: [0, 1, 1, 1, 0],
              cx: [corrC2.a.x, corrC2.a.x, corrC2.b.x, corrC2.c.x, corrC2.c.x],
              cy: [corrC2.a.y, corrC2.a.y, corrC2.b.y, corrC2.c.y, corrC2.c.y],
            }}
            transition={{ delay: PULSE, duration: 1.1, times: [0, 0.05, 0.45, 0.9, 1], ease: "easeInOut" }}
          />
        ) : null}
        {NODES.map((node, index) => {
          const claim = node.kind === "claim";
          const delay =
            node.arrives === "correction"
              ? AT.correction
              : claim
                ? AT.claims
                : AT.neighbours + index * AT.neighbourStep;
          const risk = node.id === "h1";
          return (
            <motion.g
              key={node.id}
              className={`bb-mini-node kind-${node.kind}${node.tone ? ` tone-${node.tone}` : ""}`}
              role="button"
              tabIndex={0}
              aria-label={`${node.label}: open in the full graph`}
              onClick={() => open(node.full)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  open(node.full);
                }
              }}
              initial={reduced ? false : { opacity: 0, scale: claim ? 0.4 : 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={
                reduced
                  ? { duration: 0 }
                  : claim
                    ? { delay, type: "spring", stiffness: 320, damping: 16 }
                    : when(delay)
              }
              style={{ transformOrigin: `${node.x}px ${node.y}px` }}
            >
              {reads[node.id] ? <circle className="bb-mini-ring" cx={node.x} cy={node.y} r={21} /> : null}
              {risk ? (
                <motion.circle
                  className="bb-risk-ring"
                  cx={node.x}
                  cy={node.y}
                  r={11}
                  initial={reduced ? false : { opacity: 0, scale: 0.5 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={when(AT_RISK)}
                  style={{ transformOrigin: `${node.x}px ${node.y}px` }}
                />
              ) : null}
              {claim ? null : (
                <rect
                  className="bb-mini-hit"
                  x={node.x - 14}
                  y={node.y > 150 ? node.y - 14 : node.y - 26}
                  width={28}
                  height={40}
                />
              )}
              <circle cx={node.x} cy={node.y} r={claim ? 16 : 6} />
              <text
                x={node.x}
                y={claim ? node.y + 4.5 : node.y > 150 ? node.y + 20 : node.y - 12}
                textAnchor="middle"
              >
                {node.label}
              </text>
            </motion.g>
          );
        })}
        {notes.map((item) => (
          <g key={item.node.id} className="bb-mini-node kind-lab">
            <circle cx={item.node.x} cy={item.node.y} r={6} />
            <text x={item.node.x} y={item.node.y - 12} textAnchor="middle">
              {item.node.label}
            </text>
          </g>
        ))}
      </svg>
      <figcaption>
        <motion.p
          className="bb-graph-risk"
          initial={reduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={when(AT_RISK + 0.1)}
        >
          The 2026 correction contests C2, and your cathode hypothesis rests on it.
        </motion.p>
        {notes.map((item) => (
          <p key={item.claim} className="bb-your-note">
            <span className="bb-you">You on {item.claim.toUpperCase()}</span>
            {item.note}
          </p>
        ))}
        <p className="bb-graph-hint">Open the full graph to read each node in the paper's words.</p>
        <ul className="bb-legend">
          {LEGEND.map((item) => (
            <li key={item.kind}>
              <svg viewBox="0 0 22 8" aria-hidden="true">
                <path className={`bb-edge kind-${item.kind}`} d="M 1 4 L 21 4" />
              </svg>
              {item.label}
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}
