/**
 * The whole graph in the window, over the chat and the paper. It builds as it opens: the papers, then the
 * claims landing among them, then each link in turn, then anything that arrived later and what it carries
 * through the graph. Wheel zooms, a drag pans, a node opens the words it was cut from. A claim the reader
 * edited wears a ring, and their note joins the graph as a node of its own.
 */

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type LinkKind = "support" | "conflict" | "qualify" | "depend";

export type FullNode = {
  id: string;
  /** On the node: a claim's id, a paper's short name. */
  label: string;
  /** Under a claim: what it says, short. */
  caption?: string;
  x: number;
  y: number;
  kind: "claim" | "paper" | "lab";
  /** A claim's color, from its verdict. */
  tone?: string;
  /** It joins after the first links are drawn, like a correction that came out later. */
  late?: boolean;
  /** The reader edited it. */
  ring?: boolean;
  kicker: string;
  rows: { id: string; title: string; quote?: string }[];
  cite?: string;
  url?: string;
  /** It was cut from a passage on the open PDF. */
  passage?: boolean;
  /** Where the reader's note on it sits. Under it, unless the layout says otherwise. */
  noteAt?: { x: number; y: number };
};

export type FullEdge = { id: string; from: string; to: string; kind: LinkKind | "from"; late?: boolean };

export type FullNote = { claim: string; note: string };

const LEGEND: { kind: LinkKind; label: string; verb: [string, string] }[] = [
  { kind: "support", label: "Supports", verb: ["Supports", "Supported by"] },
  { kind: "conflict", label: "Conflicts", verb: ["Conflicts with", "Contested by"] },
  { kind: "qualify", label: "Qualifies", verb: ["Qualifies", "Qualified by"] },
  { kind: "depend", label: "Depends on", verb: ["Depends on", "Relied on by"] },
];
const verbOf = (kind: LinkKind) => LEGEND.find((item) => item.kind === kind)?.verb ?? ["", ""];

/** When each part arrives, in seconds from opening. */
export function timeline(nodes: FullNode[], edges: FullEdge[]) {
  const early = edges.filter((edge) => !edge.late);
  const late = edges.filter((edge) => edge.late);
  const settled = nodes.filter((node) => node.kind !== "claim" && !node.late);
  const nodeAt = new Map<string, number>();
  settled.forEach((node, index) => {
    nodeAt.set(node.id, 0.1 + index * 0.05);
  });
  const claims = 0.2 + settled.length * 0.05;
  for (const node of nodes) if (node.kind === "claim" && !node.late) nodeAt.set(node.id, claims);
  const links = claims + 0.4;
  const edgeAt = new Map<string, number>();
  early.forEach((edge, index) => {
    edgeAt.set(edge.id, links + index * 0.09);
  });
  const arrive = links + early.length * 0.09 + 0.25;
  for (const node of nodes) if (node.late) nodeAt.set(node.id, arrive);
  late.forEach((edge, index) => {
    edgeAt.set(edge.id, arrive + 0.35 + index * 0.14);
  });
  const pulse = arrive + 0.35 + late.length * 0.14 + 0.3;
  return { nodeAt, edgeAt, pulse, risk: pulse + 1.1 };
}

export function FullGraph({
  id,
  title,
  meta,
  nodes,
  edges,
  notes = [],
  pulse,
  risk,
  width,
  height,
  initial,
  onShow,
  onClose,
}: {
  id: string;
  title: string;
  meta: string;
  nodes: FullNode[];
  edges: FullEdge[];
  notes?: FullNote[];
  /** Node ids a pulse runs through, once the graph is built. */
  pulse?: string[];
  /** The node the pulse lands on, and what that means. */
  risk?: { node: string; text: string };
  width: number;
  height: number;
  /** The node open when the graph opens. */
  initial?: string;
  onShow?: (node: string) => void;
  onClose: () => void;
}) {
  const reduced = useReducedMotion() ?? false;
  const [selected, setSelected] = useState(initial);
  const [hovered, setHovered] = useState<string>();
  const times = useMemo(() => timeline(nodes, edges), [nodes, edges]);
  const noteNodes = notes.flatMap((item) => {
    const claim = nodes.find((node) => node.id === item.claim);
    if (!claim) return [];
    const spot = claim.noteAt ?? { x: claim.x, y: claim.y + 86 };
    return [{ id: `note-${item.claim}`, claim: item.claim, note: item.note, ...spot }];
  });
  const at = (nodeId: string) =>
    nodes.find((node) => node.id === nodeId) ?? noteNodes.find((node) => node.id === nodeId);
  const when = (delay: number, duration = 0.35) => (reduced ? { duration: 0 } : { delay, duration });

  const focus = hovered ?? selected;
  const near = useMemo(() => {
    if (!focus) return undefined;
    const set = new Set([focus]);
    for (const edge of edges) {
      if (edge.from === focus) set.add(edge.to);
      if (edge.to === focus) set.add(edge.from);
    }
    for (const note of noteNodes)
      if (note.claim === focus || note.id === focus) set.add(note.claim).add(note.id);
    return set;
  }, [focus, edges, noteNodes]);

  const shell = useRef<HTMLElement>(null);
  useEffect(() => {
    shell.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const svg = useRef<SVGSVGElement>(null);
  const viewport = useRef<SVGGElement>(null);
  const view = useRef({ k: 1, x: 0, y: 0 });
  const apply = () => {
    const { k, x, y } = view.current;
    viewport.current?.setAttribute("transform", `translate(${x} ${y}) scale(${k})`);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: the listeners read the view through a ref
  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const local = (event: { clientX: number; clientY: number }) => {
      const box = element.getBoundingClientRect();
      const scale = Math.max(width / box.width, height / box.height);
      return {
        x: (event.clientX - box.left - (box.width - width / scale) / 2) * scale,
        y: (event.clientY - box.top - (box.height - height / scale) / 2) * scale,
      };
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const point = local(event);
      const { k, x, y } = view.current;
      const next = Math.max(0.6, Math.min(3, k * Math.exp(-event.deltaY * 0.0015)));
      view.current = {
        k: next,
        x: point.x - ((point.x - x) * next) / k,
        y: point.y - ((point.y - y) * next) / k,
      };
      apply();
    };
    let drag: { x: number; y: number; vx: number; vy: number } | undefined;
    const onDown = (event: PointerEvent) => {
      if ((event.target as Element).closest(".fg-node")) return;
      const point = local(event);
      drag = { ...point, vx: view.current.x, vy: view.current.y };
      element.setPointerCapture(event.pointerId);
    };
    const onMove = (event: PointerEvent) => {
      if (!drag) return;
      const point = local(event);
      view.current = { ...view.current, x: drag.vx + point.x - drag.x, y: drag.vy + point.y - drag.y };
      apply();
    };
    const onUp = () => {
      drag = undefined;
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    element.addEventListener("pointerdown", onDown);
    element.addEventListener("pointermove", onMove);
    element.addEventListener("pointerup", onUp);
    return () => {
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("pointerdown", onDown);
      element.removeEventListener("pointermove", onMove);
      element.removeEventListener("pointerup", onUp);
    };
  }, [width, height]);
  const fit = () => {
    view.current = { k: 1, x: 0, y: 0 };
    apply();
  };

  const toggle = (nodeId: string) => setSelected((current) => (current === nodeId ? undefined : nodeId));
  const route = (pulse ?? []).map(at).filter((node) => node !== undefined);
  const chosen = selected ? nodes.find((node) => node.id === selected) : undefined;
  const used = new Set(edges.map((edge) => edge.kind));

  return createPortal(
    <motion.section
      ref={shell}
      className="fg-window"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      tabIndex={-1}
      initial={reduced ? false : { opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={reduced ? undefined : { opacity: 0, scale: 0.98 }}
      transition={{ duration: 0.3, ease: [0.2, 0.9, 0.25, 1] }}
    >
      <header className="fg-head">
        <div>
          <h2>{title}</h2>
          <p>{meta}</p>
        </div>
        <div className="fg-head-actions">
          <button type="button" className="fg-button" onClick={fit}>
            Fit
          </button>
          <button type="button" className="fg-button" onClick={onClose} aria-label="Close the graph">
            Close
          </button>
        </div>
      </header>
      <div className="fg-body">
        <div className="fg-stage">
          <svg
            ref={svg}
            className={`fg-svg${near ? " has-focus" : ""}`}
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={title}
            onClick={(event) => {
              if (!(event.target as Element).closest(".fg-node")) setSelected(undefined);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") setSelected(undefined);
            }}
          >
            <g ref={viewport}>
              {edges.map((edge) => {
                const a = at(edge.from);
                const b = at(edge.to);
                if (!a || !b) return null;
                const d = `M ${a.x} ${a.y} L ${b.x} ${b.y}`;
                const mask = `${id}-fg-${edge.id}`;
                const dim = near && !(near.has(edge.from) && near.has(edge.to));
                // Drawing in animates the stroke dash, so it runs on a mask and the edge keeps its dash pattern.
                return (
                  <g key={edge.id} className={dim ? "is-dim" : undefined}>
                    <mask id={mask} maskUnits="userSpaceOnUse">
                      <motion.path
                        d={d}
                        stroke="white"
                        strokeWidth={8}
                        strokeLinecap="round"
                        fill="none"
                        initial={reduced ? false : { pathLength: 0, opacity: 0 }}
                        animate={{ pathLength: 1, opacity: 1 }}
                        transition={when(times.edgeAt.get(edge.id) ?? 0, 0.5)}
                      />
                    </mask>
                    <path className={`fg-edge kind-${edge.kind}`} d={d} mask={`url(#${mask})`}>
                      {edge.kind === "from" ? null : (
                        <title>{`${labelOf(a)} ${verbOf(edge.kind)[0].toLowerCase()} ${labelOf(b)}`}</title>
                      )}
                    </path>
                  </g>
                );
              })}
              {noteNodes.map((note) => {
                const claim = at(note.claim);
                return claim ? (
                  <path
                    key={note.id}
                    className={`fg-edge kind-qualify${near && !near.has(note.id) ? " is-dim" : ""}`}
                    d={`M ${note.x} ${note.y} L ${claim.x} ${claim.y}`}
                  />
                ) : null;
              })}
              {!reduced && route.length > 1 ? (
                <motion.circle
                  className="fg-pulse"
                  r={6}
                  initial={{ opacity: 0, cx: route[0].x, cy: route[0].y }}
                  animate={{
                    opacity: [0, 1, ...route.slice(1).map(() => 1), 0],
                    cx: [route[0].x, ...route.map((node) => node.x), route.at(-1)?.x ?? 0],
                    cy: [route[0].y, ...route.map((node) => node.y), route.at(-1)?.y ?? 0],
                  }}
                  transition={{ delay: times.pulse, duration: 0.6 * route.length, ease: "easeInOut" }}
                />
              ) : null}
              {nodes.map((node) => {
                const claim = node.kind === "claim";
                const below = node.y > height * 0.55;
                return (
                  <motion.g
                    key={node.id}
                    className={`fg-node kind-${node.kind}${selected === node.id ? " is-selected" : ""}${near && !near.has(node.id) ? " is-dim" : ""}`}
                    style={
                      {
                        "--tone": node.tone,
                        transformOrigin: `${node.x}px ${node.y}px`,
                      } as CSSProperties
                    }
                    role="button"
                    tabIndex={0}
                    aria-label={`${node.label}${node.caption ? `: ${node.caption}` : ""}`}
                    aria-pressed={selected === node.id}
                    data-node={node.id}
                    onClick={() => toggle(node.id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        toggle(node.id);
                      }
                    }}
                    onPointerEnter={() => setHovered(node.id)}
                    onPointerLeave={() => setHovered(undefined)}
                    initial={reduced ? false : { opacity: 0, scale: claim ? 0.4 : 0.8 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={
                      reduced
                        ? { duration: 0 }
                        : claim && !node.late
                          ? {
                              delay: times.nodeAt.get(node.id) ?? 0,
                              type: "spring",
                              stiffness: 320,
                              damping: 16,
                            }
                          : when(times.nodeAt.get(node.id) ?? 0)
                    }
                  >
                    <rect
                      className="fg-hit"
                      x={node.x - 46}
                      y={claim ? node.y - 26 : below ? node.y - 14 : node.y - 34}
                      width={92}
                      height={claim ? 70 : 50}
                    />
                    {node.ring ? <circle className="fg-ring" cx={node.x} cy={node.y} r={29} /> : null}
                    {risk?.node === node.id ? (
                      <motion.circle
                        className="fg-risk"
                        cx={node.x}
                        cy={node.y}
                        r={16}
                        initial={reduced ? false : { opacity: 0, scale: 0.5 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={when(times.risk)}
                        style={{ transformOrigin: `${node.x}px ${node.y}px` }}
                      />
                    ) : null}
                    <circle className="fg-dot" cx={node.x} cy={node.y} r={claim ? 22 : 8} />
                    {claim ? (
                      <>
                        <text className="fg-id" x={node.x} y={node.y + 5.5} textAnchor="middle">
                          {node.label}
                        </text>
                        {node.caption ? (
                          <text className="fg-caption" x={node.x} y={node.y + 42} textAnchor="middle">
                            {node.caption}
                          </text>
                        ) : null}
                      </>
                    ) : (
                      <text
                        className="fg-label"
                        x={node.x}
                        y={below ? node.y + 26 : node.y - 16}
                        textAnchor="middle"
                      >
                        {node.label}
                      </text>
                    )}
                  </motion.g>
                );
              })}
              {noteNodes.map((note) => (
                <g
                  key={note.id}
                  className={`fg-node kind-note${near && !near.has(note.id) ? " is-dim" : ""}`}
                >
                  <circle className="fg-dot" cx={note.x} cy={note.y} r={7} />
                  <text className="fg-label" x={note.x} y={note.y + 24} textAnchor="middle">
                    Your note
                  </text>
                </g>
              ))}
            </g>
          </svg>
          <div className="fg-foot">
            {risk ? (
              <motion.p
                className="fg-risk-text"
                initial={reduced ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={when(times.risk + 0.1)}
              >
                {risk.text}
              </motion.p>
            ) : null}
            <ul className="fg-legend">
              {LEGEND.filter((item) => used.has(item.kind)).map((item) => (
                <li key={item.kind}>
                  <svg viewBox="0 0 22 8" aria-hidden="true">
                    <path className={`fg-edge kind-${item.kind}`} d="M 1 4 L 21 4" />
                  </svg>
                  {item.label}
                </li>
              ))}
              {notes.length ? (
                <li>
                  <svg viewBox="0 0 22 8" aria-hidden="true">
                    <circle className="fg-note-key" cx={11} cy={4} r={3.5} />
                  </svg>
                  Your note
                </li>
              ) : null}
            </ul>
          </div>
        </div>
        <AnimatePresence mode="wait">
          {chosen ? (
            <Detail
              key={chosen.id}
              node={chosen}
              nodes={nodes}
              edges={edges}
              note={notes.find((item) => item.claim === chosen.id)?.note}
              onShow={onShow}
              onClose={() => setSelected(undefined)}
            />
          ) : (
            <motion.aside
              key="hint"
              className="fg-detail is-hint"
              initial={reduced ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            >
              <p>Click a node to read the words it was cut from. Scroll to zoom, drag to move.</p>
              {notes.map((item) => (
                <p key={item.claim} className="fg-your-note">
                  <span>You on {labelOf(at(item.claim))}</span>
                  {item.note}
                </p>
              ))}
            </motion.aside>
          )}
        </AnimatePresence>
      </div>
    </motion.section>,
    document.body,
  );
}

const labelOf = (node: { label?: string; id: string } | undefined) =>
  node ? ("label" in node && node.label ? node.label : node.id) : "";

/** A node's rows: each claim in the paper's words, the paper, how it connects, and the reader's note. */
function Detail({
  node,
  nodes,
  edges,
  note,
  onShow,
  onClose,
}: {
  node: FullNode;
  nodes: FullNode[];
  edges: FullEdge[];
  note?: string;
  onShow?: (node: string) => void;
  onClose: () => void;
}) {
  const reduced = useReducedMotion() ?? false;
  const links = edges.filter(
    (edge) => edge.kind !== "from" && (edge.from === node.id || edge.to === node.id),
  );
  const nameOf = (nodeId: string) => labelOf(nodes.find((item) => item.id === nodeId));
  return (
    <motion.aside
      className="fg-detail"
      aria-label={node.label}
      initial={reduced ? false : { opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0 }}
      exit={reduced ? undefined : { opacity: 0, x: 16 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
    >
      <div className="fg-detail-head">
        <span className="fg-kicker">{node.kicker}</span>
        <button type="button" className="fg-button" onClick={onClose}>
          Close
        </button>
      </div>
      {node.rows.map((row) => (
        <div key={row.id} className="fg-row">
          <strong>{row.title}</strong>
          {row.quote ? <blockquote>“{row.quote}”</blockquote> : null}
        </div>
      ))}
      {node.cite ? <p className="fg-cite">{node.cite}</p> : null}
      {note ? (
        <p className="fg-your-note">
          <span>Your note</span>
          {note}
        </p>
      ) : null}
      {links.length ? (
        <ul className="fg-links">
          {links.map((edge) => {
            const outgoing = edge.from === node.id;
            return (
              <li key={edge.id}>
                <span className={`fg-link-kind kind-${edge.kind}`}>
                  {verbOf(edge.kind as LinkKind)[outgoing ? 0 : 1]}
                </span>
                {nameOf(outgoing ? edge.to : edge.from)}
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="fg-actions">
        {node.passage && onShow ? (
          <button type="button" className="fg-button is-primary" onClick={() => onShow(node.id)}>
            Show in the PDF
          </button>
        ) : null}
        {node.url ? (
          <a className="fg-button" href={node.url} target="_blank" rel="noreferrer">
            Open paper
          </a>
        ) : null}
      </div>
    </motion.aside>
  );
}
