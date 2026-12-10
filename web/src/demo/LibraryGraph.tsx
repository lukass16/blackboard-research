/**
 * The lab library as the full graph: every paper, A-Lab's claims, the lab's hypothesis, and the 2026
 * correction that arrives last and carries its word through C2 to the hypothesis. The reader's edits show as
 * rings and notes.
 */

import { createContext, useContext } from "react";
import { type FullEdge, FullGraph, type FullNode } from "../claims/FullGraph";
import { CLAIMS, claimLinks, PAPERS } from "./a-lab/knowledge";
import { C1, C2, claimTone } from "./a-lab/paper";
import { useEdits } from "./yours";

export const WIDTH = 1000;
export const HEIGHT = 600;

const TONE = {
  evidence: "#1fe08a",
  claim: "#ffd60a",
  partial: "#ff9f1c",
  fail: "#ff4b4b",
  open: "#8f8c84",
} as const;

/** The passage on the PDF each A-Lab claim was cut from. */
export const PDF_PASSAGE: Record<string, string> = { c1: "made", c2: "new", o1: "rietveld" };

type Place = { id: string; rows: string[]; x: number; y: number; noteAt?: { x: number; y: number } };

/** Where each node sits. A-Lab's claims in the middle, what they rest on to the left and right. */
const PLACES: Place[] = [
  { id: "c1", rows: ["c1"], x: 400, y: 300, noteAt: { x: 400, y: 412 } },
  { id: "c2", rows: ["c2"], x: 600, y: 300, noteAt: { x: 600, y: 412 } },
  { id: "o1", rows: ["o1"], x: 700, y: 466 },
  { id: "h1", rows: ["h1"], x: 860, y: 430 },
  { id: "p-xrdaa", rows: ["xrd-model"], x: 210, y: 170 },
  { id: "p-dara", rows: ["dara-multi"], x: 330, y: 90 },
  { id: "p-arrows", rows: ["arrows-fewer"], x: 200, y: 450 },
  { id: "p-prx", rows: ["prx-novel", "prx-disorder", "prx-rietveld"], x: 500, y: 480 },
  { id: "p-correction", rows: ["corr-36", "corr-novel", "corr-leak"], x: 500, y: 140 },
  { id: "p-leakage", rows: ["leak-294"], x: 690, y: 60 },
  { id: "p-gnome", rows: ["gnome-2m"], x: 790, y: 180 },
  { id: "p-cheetham", rows: ["cheetham-novel"], x: 880, y: 70 },
  { id: "p-bartel", rows: ["bartel-stability"], x: 920, y: 280 },
];

const CAPTION: Record<string, string> = {
  c1: "Made 41 of 58",
  c2: "The targets were new",
  o1: "A known material?",
};

const placeOf = (row: string) => PLACES.find((place) => place.rows.includes(row));
const rowOf = (id: string) => CLAIMS.find((row) => row.id === id);
const paperOf = (id: string) => PAPERS.find((row) => row.id === id);

function nodeFor(place: Place, ring: boolean): FullNode {
  const rows = place.rows.flatMap((id) => {
    const row = rowOf(id);
    return row ? [{ id, title: row.title, quote: row.excerpt }] : [];
  });
  const first = rowOf(place.rows[0]);
  const paper = paperOf(first?.paper ?? place.id);
  const cite = paper ? `${paper.authors.replace(/\.$/, "")}. ${paper.venue}, ${paper.year}.` : undefined;
  const base = { id: place.id, x: place.x, y: place.y, rows, cite, url: paper?.url, noteAt: place.noteAt };
  if (place.id === "h1")
    return { ...base, label: "Our hypothesis", kind: "lab", kicker: "Your lab · hypothesis" };
  if (first?.paper === "p-alab") {
    const tone = place.id === "o1" ? TONE.open : TONE[claimTone(place.id === "c1" ? C1 : C2)];
    return {
      ...base,
      label: place.id.toUpperCase(),
      caption: CAPTION[place.id],
      kind: "claim",
      tone,
      ring,
      passage: Boolean(PDF_PASSAGE[place.id]),
      kicker: place.id === "o1" ? "Blackboard · open objection" : "A-Lab · claim",
    };
  }
  return {
    ...base,
    label: paper?.meta.short ?? place.id,
    kind: "paper",
    late: paper?.meta.arrives === "correction",
    kicker: paper ? `${paper.meta.short} · ${paper.year}` : "Paper",
  };
}

/** Every library link between two nodes, once per pair and kind. A link to the correction arrives with it. */
export const LIBRARY_EDGES: FullEdge[] = (() => {
  const seen = new Set<string>();
  const edges: FullEdge[] = [];
  for (const link of claimLinks()) {
    const from = placeOf(link.source);
    const to = placeOf(link.target);
    if (!from || !to || from === to) continue;
    const id = `${from.id}-${link.kind}-${to.id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const late = [from.id, to.id].includes("p-correction");
    edges.push({ id, from: from.id, to: to.id, kind: link.kind, late });
  }
  return edges;
})();

export const libraryNodes = (edited: (id: string) => boolean) =>
  PLACES.map((place) => nodeFor(place, edited(place.id)));

/** Opens the full graph, at a node if one is named. */
export const GraphOpenContext = createContext<(node?: string) => void>(() => {});
export const useOpenGraph = () => useContext(GraphOpenContext);

export function LibraryGraph({
  initial,
  onShow,
  onClose,
}: {
  initial?: string;
  onShow: (passage: string) => void;
  onClose: () => void;
}) {
  const { reads } = useEdits();
  const notes = Object.entries(reads).flatMap(([claim, read]) =>
    read.note ? [{ claim, note: read.note }] : [],
  );
  return (
    <FullGraph
      id="library"
      title="Lab library"
      meta={`${PAPERS.length} papers · ${CLAIMS.length} claims · how A-Lab's claims connect`}
      nodes={libraryNodes((id) => Boolean(reads[id]))}
      edges={LIBRARY_EDGES}
      notes={notes}
      pulse={["p-correction", "c2", "h1"]}
      risk={{ node: "h1", text: "The 2026 correction contests C2, and your cathode hypothesis rests on it." }}
      width={WIDTH}
      height={HEIGHT}
      initial={initial}
      onShow={(node) => {
        const passage = PDF_PASSAGE[node];
        if (passage) onShow(passage);
      }}
      onClose={onClose}
    />
  );
}
