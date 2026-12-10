/**
 * The claims of a paper the person sent, as a small graph under the reply, in the demo's style: the paper,
 * each claim in its tone, the links between claims in their kind's line, and a legend that names the kinds.
 * A claim the person marked wears a ring; a pinned note joins as a node of its own. It re-reads the paper
 * as it changes, and a click on a claim opens it on the PDF. The whole graph opens in the window from here.
 */

import { AnimatePresence } from "motion/react";
import { type CSSProperties, useEffect, useState } from "react";
import { useApp } from "../workspace/app-context";
import { type FullEdge, FullGraph, type FullNode } from "./FullGraph";
import { type Claim, shorten } from "./model";
import { type ClaimLink, claimTone, readPaper, type StoredPaper, TONE_COLOR } from "./paper";

/** The file reader listens for this and opens the claim on its paper. */
export const CLAIM_EVENT = "blackboard-claim";
export type ClaimFocus = { path: string; id: string };

const WIDTH = 400;
const LEGEND: { kind: ClaimLink["kind"]; label: string; verb: string }[] = [
  { kind: "support", label: "Supports", verb: "supports" },
  { kind: "conflict", label: "Conflicts", verb: "conflicts with" },
  { kind: "qualify", label: "Qualifies", verb: "qualifies" },
  { kind: "depend", label: "Depends on", verb: "depends on" },
];

type Spot = { x: number; y: number };

/** The paper at the top, the claims in a row under it, every other one a little lower so links can bend. */
export function claimLayout(count: number): { paper: Spot; claims: Spot[]; height: number } {
  const gap = count > 1 ? Math.min(110, (WIDTH - 80) / (count - 1)) : 0;
  const left = WIDTH / 2 - (gap * (count - 1)) / 2;
  const claims = Array.from({ length: count }, (_, index) => ({
    x: left + gap * index,
    y: count > 3 && index % 2 ? 136 : 108,
  }));
  return { paper: { x: WIDTH / 2, y: 30 }, claims, height: 220 };
}

const FULL = { width: 1000, height: 600 };

/**
 * The full graph: the paper at the top, its claims on an arc under it, and a claim's note under the claim. A
 * link between two claims is a chord of the arc, so it never runs through the paper.
 */
export function fullLayout(count: number) {
  return {
    paper: { x: FULL.width / 2, y: 90 },
    claims: Array.from({ length: count }, (_, index) => {
      const angle = (Math.PI * (index + 0.5)) / count;
      const spot = { x: FULL.width / 2 - Math.cos(angle) * 390, y: 240 + Math.sin(angle) * 200 };
      return { ...spot, note: { x: spot.x, y: spot.y + 92 } };
    }),
  };
}

function fullGraphOf(paper: StoredPaper): { nodes: FullNode[]; edges: FullEdge[] } {
  const layout = fullLayout(paper.claims.length);
  const nodes: FullNode[] = [
    {
      id: "paper",
      label: paper.title.length > 44 ? `${paper.title.slice(0, 42)}…` : paper.title,
      kind: "paper",
      ...layout.paper,
      kicker: "Paper",
      rows: [{ id: "title", title: paper.title }],
    },
    ...paper.claims.map((claim, index): FullNode => {
      const spot = layout.claims[index];
      const caption = shorten(claim.text).replace(/\.$/, "");
      return {
        id: claim.id,
        label: claim.id.toUpperCase(),
        caption: caption.length > 30 ? `${caption.slice(0, 28)}…` : caption,
        kind: "claim",
        x: spot.x,
        y: spot.y,
        noteAt: spot.note,
        tone: TONE_COLOR[claimTone(claim)],
        ring: Boolean(claim.lab),
        kicker: `${claim.id.toUpperCase()} · ${claim.locator}`,
        rows: [{ id: claim.id, title: claim.text, quote: claim.excerpt }],
        cite: paper.title,
        passage: true,
      };
    }),
  ];
  const ids = new Set(paper.claims.map((claim) => claim.id));
  const edges: FullEdge[] = [
    ...paper.claims.map((claim) => ({
      id: `from-${claim.id}`,
      from: "paper",
      to: claim.id,
      kind: "from" as const,
    })),
    ...(paper.links ?? [])
      .filter((link) => ids.has(link.from) && ids.has(link.to))
      .map((link) => ({ id: `${link.from}-${link.kind}-${link.to}`, ...link })),
  ];
  return { nodes, edges };
}

/** A link between two claims bends below the row, away from the lines to the paper. */
function curve(a: Spot, b: Spot) {
  const dip = 30 + Math.abs(b.x - a.x) * 0.18;
  return `M ${a.x} ${a.y} Q ${(a.x + b.x) / 2} ${Math.max(a.y, b.y) + dip} ${b.x} ${b.y}`;
}

export function ClaimGraph({ path }: { path: string }) {
  const { core, openArtefact } = useApp();
  const [paper, setPaper] = useState<StoredPaper>();
  const [full, setFull] = useState<{ node?: string }>();
  useEffect(() => {
    if (!core) return;
    let live = true;
    const read = () =>
      core.call("artefacts/read", { path }).then(
        (result) => live && setPaper(readPaper(result.html)),
        () => live && setPaper(undefined),
      );
    void read();
    const off = core.on("artefacts/changed", (changed) => {
      if (changed.path === path) void read();
    });
    return () => {
      live = false;
      off();
    };
  }, [core, path]);

  if (!paper?.claims.length) return null;
  const { claims } = paper;
  const layout = claimLayout(claims.length);
  const at = new Map(claims.map((claim, index) => [claim.id, layout.claims[index]]));
  const links = (paper.links ?? []).filter((link) => at.has(link.from) && at.has(link.to));
  const notes = claims.flatMap((claim) =>
    claim.lab?.action === "pin" && claim.lab.note ? [{ claim, note: claim.lab.note }] : [],
  );
  const show = (claim: Claim) => {
    openArtefact(path);
    window.dispatchEvent(new CustomEvent<ClaimFocus>(CLAIM_EVENT, { detail: { path, id: claim.id } }));
  };
  const used = new Set(links.map((link) => link.kind));
  const graph = full ? fullGraphOf(paper) : undefined;
  return (
    <figure className="claim-graph">
      <div className="claim-graph-head">
        <span>
          {claims.length} claims{links.length ? ` · ${links.length} links` : ""}
        </span>
        <button type="button" className="claim-graph-open" onClick={() => setFull({})}>
          Open full graph
        </button>
      </div>
      <svg
        className="claim-graph-svg"
        viewBox={`0 0 ${WIDTH} ${layout.height}`}
        role="img"
        aria-label={`How the claims of ${paper.title} connect`}
      >
        {claims.map((claim) => {
          const spot = at.get(claim.id) as Spot;
          return (
            <path
              key={`paper-${claim.id}`}
              className="claim-edge kind-from"
              d={`M ${layout.paper.x} ${layout.paper.y} L ${spot.x} ${spot.y}`}
            />
          );
        })}
        {links.map((link) => {
          const verb = LEGEND.find((item) => item.kind === link.kind)?.verb;
          return (
            <path
              key={`${link.from}-${link.to}`}
              className={`claim-edge kind-${link.kind}`}
              d={curve(at.get(link.from) as Spot, at.get(link.to) as Spot)}
            >
              <title>{`${link.from.toUpperCase()} ${verb} ${link.to.toUpperCase()}`}</title>
            </path>
          );
        })}
        {notes.map(({ claim }) => {
          const spot = at.get(claim.id) as Spot;
          return (
            <path
              key={`note-${claim.id}`}
              className="claim-edge kind-qualify"
              d={`M ${spot.x} ${spot.y} L ${spot.x} ${spot.y + 58}`}
            />
          );
        })}
        <g className="claim-node kind-paper">
          <circle cx={layout.paper.x} cy={layout.paper.y} r={6} />
          <text x={layout.paper.x} y={layout.paper.y - 12} textAnchor="middle">
            {paper.title.length > 52 ? `${paper.title.slice(0, 50)}…` : paper.title}
          </text>
        </g>
        {claims.map((claim) => {
          const spot = at.get(claim.id) as Spot;
          return (
            // biome-ignore lint/a11y/useSemanticElements: an SVG node cannot be a button element
            <g
              key={claim.id}
              className="claim-node kind-claim"
              style={{ "--tone": TONE_COLOR[claimTone(claim)] } as CSSProperties}
              role="button"
              tabIndex={0}
              aria-label={`${claim.id.toUpperCase()}: ${claim.text}`}
              onClick={() => show(claim)}
              onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && show(claim)}
            >
              <title>{claim.text}</title>
              {claim.lab ? <circle className="claim-ring" cx={spot.x} cy={spot.y} r={21} /> : null}
              <circle cx={spot.x} cy={spot.y} r={16} />
              <text x={spot.x} y={spot.y + 4.5} textAnchor="middle">
                {claim.id.toUpperCase()}
              </text>
            </g>
          );
        })}
        {notes.map(({ claim }) => {
          const spot = at.get(claim.id) as Spot;
          return (
            <g key={`note-node-${claim.id}`} className="claim-node kind-lab">
              <circle cx={spot.x} cy={spot.y + 58} r={6} />
              <text x={spot.x} y={spot.y + 78} textAnchor="middle">
                Your note
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption>
        <ol className="claim-graph-list">
          {claims.map((claim) => (
            <li key={claim.id} style={{ "--tone": TONE_COLOR[claimTone(claim)] } as CSSProperties}>
              <button type="button" onClick={() => show(claim)}>
                <span className="claim-graph-id">{claim.id.toUpperCase()}</span>
                {claim.text}
                <span className="claim-graph-where">{claim.locator}</span>
              </button>
            </li>
          ))}
        </ol>
        {notes.map(({ claim, note }) => (
          <p key={claim.id} className="claim-graph-note">
            <span>You on {claim.id.toUpperCase()}</span>
            {note}
          </p>
        ))}
        {used.size ? (
          <ul className="claim-legend">
            {LEGEND.filter((item) => used.has(item.kind)).map((item) => (
              <li key={item.kind}>
                <svg viewBox="0 0 22 8" aria-hidden="true">
                  <path className={`claim-edge kind-${item.kind}`} d="M 1 4 L 21 4" />
                </svg>
                {item.label}
              </li>
            ))}
          </ul>
        ) : null}
      </figcaption>
      <AnimatePresence>
        {graph ? (
          <FullGraph
            key="full"
            id={`claims-${path.replace(/[^a-z0-9]/gi, "-")}`}
            title={paper.title}
            meta={`${claims.length} claims · how they connect`}
            nodes={graph.nodes}
            edges={graph.edges}
            notes={notes.map(({ claim, note }) => ({ claim: claim.id, note }))}
            width={FULL.width}
            height={FULL.height}
            initial={full?.node}
            onShow={(node) => {
              const claim = claims.find((item) => item.id === node);
              if (!claim) return;
              setFull(undefined);
              show(claim);
            }}
            onClose={() => setFull(undefined)}
          />
        ) : null}
      </AnimatePresence>
    </figure>
  );
}
