/**
 * The lab's library as one graph. React draws the nodes and links once; a per-frame loop moves them. That
 * loop reads the demo clock for entrances, growing links and pulses, and tweens between lens layouts, so the
 * graph never re-renders while it animates.
 */

import { motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CLAIMS } from "./a-lab/knowledge";
import { ALAB_EDGE_ORDER, CORRECTION_EDGE_ORDER, KNOWLEDGE, S } from "./a-lab/script";
import { useClock, useCue } from "./clock";
import {
  CLUSTER_LABELS,
  EDGES,
  type GraphEdge,
  HEIGHT,
  type Lens,
  layout,
  NODES,
  type Point,
  WIDTH,
  YEARS,
} from "./graph-layout";

const KEY = new Set(["c1", "c2", "h1", "o1"]);
/** Labels short enough to sit on the graph. The full claim is in the row's panel. */
const SHORT: Record<string, string> = {
  c1: "C1 · Made 41 of 58",
  c2: "C2 · The targets were new",
  o1: "Open · A known material?",
  h1: "Our lab · Cathode hypothesis",
};
const arrivesOf = (id: string) => CLAIMS.find((row) => row.id === id)?.meta.arrives ?? paperArrives(id);
const paperArrives = (id: string) =>
  id === "p-alab" ? "alab" : id === "p-correction" ? "correction" : undefined;

type Entrance = { at: number; dx: number; dy: number; group: "library" | "alab" | "correction" };

function entrances(): Map<string, Entrance> {
  const map = new Map<string, Entrance>();
  let library = 0;
  let alab = 0;
  let correction = 0;
  for (const node of NODES) {
    const group = arrivesOf(node.id) ?? "library";
    if (group === "alab") map.set(node.id, { at: KNOWLEDGE.alab + alab++ * 140, dx: -460, dy: 0, group });
    else if (group === "correction")
      map.set(node.id, { at: KNOWLEDGE.correction + correction++ * 120, dx: 0, dy: -260, group });
    else map.set(node.id, { at: KNOWLEDGE.library + library++ * 30, dx: 0, dy: 0, group });
  }
  return map;
}

function edgeTimes(enter: Map<string, Entrance>): Map<string, number> {
  const map = new Map<string, number>();
  for (const edge of EDGES) {
    const alab = ALAB_EDGE_ORDER.indexOf(edge.id);
    const correction = CORRECTION_EDGE_ORDER.indexOf(edge.id);
    if (alab >= 0) map.set(edge.id, KNOWLEDGE.edges + alab * KNOWLEDGE.edgeStep);
    else if (correction >= 0) map.set(edge.id, KNOWLEDGE.correctionEdges + correction * KNOWLEDGE.edgeStep);
    else map.set(edge.id, Math.max(enter.get(edge.source)?.at ?? 0, enter.get(edge.target)?.at ?? 0) + 350);
  }
  return map;
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export function KnowledgeGraph({
  lens,
  selected,
  onSelect,
}: {
  lens: Lens;
  selected?: string;
  onSelect: (id: string | undefined) => void;
}) {
  const clock = useClock();
  const layouts = useMemo(
    () => ({ papers: layout("papers"), methods: layout("methods"), timeline: layout("timeline") }),
    [],
  );
  const enter = useMemo(entrances, []);
  const edgeAt = useMemo(() => edgeTimes(enter), [enter]);

  const nodeEls = useRef(new Map<string, SVGGElement>());
  const edgeEls = useRef(new Map<string, SVGPathElement>());
  const pulseEls = useRef<(SVGCircleElement | null)[]>([]);
  const viewport = useRef<SVGGElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const view = useRef({ k: 1, x: 0, y: 0 });
  const shown = useRef(new Map<string, Point>());
  const tween = useRef<{ from: Map<string, Point>; to: Map<string, Point>; start: number } | null>(null);
  const [hovered, setHovered] = useState<string>();

  useEffect(() => {
    const to = layouts[lens].positions;
    if (!shown.current.size) {
      shown.current = new Map(to);
      return;
    }
    tween.current = { from: new Map(shown.current), to, start: performance.now() };
  }, [lens, layouts]);

  useEffect(() => {
    const draw = () => {
      const { demo } = clock;
      const t =
        demo.state > S.knowledge
          ? Number.POSITIVE_INFINITY
          : demo.state === S.knowledge
            ? clock.elapsed()
            : -1;
      const active = tween.current;
      if (active) {
        const p = easeInOut(clamp01((performance.now() - active.start) / 1100));
        for (const [id, to] of active.to) {
          const from = active.from.get(id) ?? to;
          shown.current.set(id, { x: from.x + (to.x - from.x) * p, y: from.y + (to.y - from.y) * p });
        }
        if (p >= 1) tween.current = null;
      }
      const drawn = new Map<string, Point & { o: number }>();
      for (const node of NODES) {
        const el = nodeEls.current.get(node.id);
        const base = shown.current.get(node.id);
        const entrance = enter.get(node.id);
        if (!el || !base || !entrance) continue;
        const p = t < 0 ? (entrance.group === "library" ? 1 : 0) : easeOut(clamp01((t - entrance.at) / 700));
        const x = base.x + entrance.dx * (1 - p);
        const y = base.y + entrance.dy * (1 - p);
        drawn.set(node.id, { x, y, o: p });
        el.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
        el.style.opacity = String(p);
      }
      for (const edge of EDGES) {
        const el = edgeEls.current.get(edge.id);
        const a = drawn.get(edge.source);
        const b = drawn.get(edge.target);
        if (!el || !a || !b) continue;
        const at = edgeAt.get(edge.id) ?? 0;
        const libraryOnly = t < 0 && a.o === 1 && b.o === 1;
        const p = libraryOnly ? 1 : t < 0 ? 0 : easeOut(clamp01((t - at) / 520));
        const ready = Math.min(a.o, b.o) >= 0.98 || p === 0;
        const grow = ready ? p : 0;
        el.setAttribute(
          "d",
          `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} L ${(a.x + (b.x - a.x) * grow).toFixed(1)} ${(a.y + (b.y - a.y) * grow).toFixed(1)}`,
        );
        el.style.opacity = grow > 0 ? String(Math.min(1, grow * 1.5)) : "0";
      }
      KNOWLEDGE.pulses.forEach((pulse, index) => {
        const el = pulseEls.current[index];
        const a = drawn.get(pulse.from);
        const b = drawn.get(pulse.to);
        if (!el || !a || !b) return;
        const p = t < 0 ? -1 : (t - pulse.at) / (pulse.lands - pulse.at);
        if (p < 0 || p > 1) {
          el.style.opacity = "0";
          return;
        }
        const e = easeInOut(p);
        el.setAttribute("cx", String(a.x + (b.x - a.x) * e));
        el.setAttribute("cy", String(a.y + (b.y - a.y) * e));
        el.style.opacity = "1";
      });
    };
    draw();
    return clock.subscribe(draw);
  }, [clock, enter, edgeAt]);

  // Wheel zooms around the pointer, a drag on the background pans.
  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const apply = () => {
      const { k, x, y } = view.current;
      viewport.current?.setAttribute("transform", `translate(${x} ${y}) scale(${k})`);
    };
    const local = (event: { clientX: number; clientY: number }) => {
      const rect = element.getBoundingClientRect();
      return {
        x: ((event.clientX - rect.left) / rect.width) * WIDTH,
        y: ((event.clientY - rect.top) / rect.height) * HEIGHT,
      };
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const point = local(event);
      const { k, x, y } = view.current;
      const next = Math.max(0.5, Math.min(3, k * Math.exp(-event.deltaY * 0.0015)));
      view.current = {
        k: next,
        x: point.x - ((point.x - x) * next) / k,
        y: point.y - ((point.y - y) * next) / k,
      };
      apply();
    };
    let drag: { x: number; y: number; vx: number; vy: number } | undefined;
    const onDown = (event: PointerEvent) => {
      if ((event.target as Element).closest(".bb-gnode")) return;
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
  }, []);

  const focus = hovered ?? selected;
  const near = useMemo(() => {
    if (!focus) return undefined;
    const set = new Set([focus]);
    for (const edge of EDGES) {
      if (edge.source === focus) set.add(edge.target);
      if (edge.target === focus) set.add(edge.source);
    }
    return set;
  }, [focus]);

  return (
    <svg
      ref={svg}
      className={`bb-graph lens-${lens}${near ? " has-focus" : ""}`}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="img"
      aria-label="The lab's library"
      onClick={(event) => {
        if (!(event.target as Element).closest(".bb-gnode")) onSelect(undefined);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") onSelect(undefined);
      }}
    >
      <defs>
        <filter id="bb-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="4" />
        </filter>
      </defs>
      <g ref={viewport}>
        <g className="bb-clusters">
          {CLUSTER_LABELS.map(({ method, label }) => {
            const at = layouts.methods.clusters.get(method);
            return at ? (
              <text key={method} x={at.x} y={at.y + 6} textAnchor="middle">
                {label}
              </text>
            ) : null;
          })}
        </g>
        <g className="bb-years">
          {YEARS.map(({ year, x }) => (
            <g key={year}>
              <line x1={x} x2={x} y1={40} y2={HEIGHT - 40} />
              <text x={x} y={HEIGHT - 16} textAnchor="middle">
                {year}
              </text>
            </g>
          ))}
        </g>
        <g className="bb-edges">
          {EDGES.map((edge) => (
            <path
              key={edge.id}
              ref={(el) => {
                if (el) edgeEls.current.set(edge.id, el);
              }}
              className={`bb-edge kind-${edge.kind}${near && !(near.has(edge.source) && near.has(edge.target)) ? " is-dim" : ""}${edgeHot(edge) ? " is-hot" : ""}`}
              d="M 0 0"
            />
          ))}
        </g>
        <g className="bb-pulses">
          {KNOWLEDGE.pulses.map((pulse, index) => (
            <g key={pulse.at}>
              <circle
                ref={(el) => {
                  pulseEls.current[index] = el;
                }}
                className={`bb-pulse tone-${pulse.tone}`}
                r={7}
                style={{ opacity: 0 }}
              />
            </g>
          ))}
        </g>
        <g className="bb-nodes">
          {NODES.map((node) => (
            // biome-ignore lint/a11y/useSemanticElements: an SVG group cannot be a <button>
            <g
              key={node.id}
              ref={(el) => {
                if (el) nodeEls.current.set(node.id, el);
              }}
              className={`bb-gnode kind-${node.kind}${near && !near.has(node.id) ? " is-dim" : ""}${focus === node.id ? " is-focus" : ""}${KEY.has(node.id) ? " is-key" : ""}`}
              data-node={node.id}
              role="button"
              tabIndex={0}
              aria-label={node.label}
              onKeyDown={(event) => {
                if (event.key === "Enter") onSelect(node.id);
              }}
              onPointerEnter={() => setHovered(node.id)}
              onPointerLeave={() => setHovered(undefined)}
              onClick={() => onSelect(node.id)}
              style={{ opacity: 0 }}
            >
              <NodeBody id={node.id} kind={node.kind} label={node.label} />
            </g>
          ))}
        </g>
      </g>
    </svg>
  );
}

const edgeHot = (edge: GraphEdge) =>
  edge.kind === "conflict" || edge.kind === "support" || edge.kind === "qualify";

function NodeBody({ id, kind, label }: { id: string; kind: "paper" | "claim"; label: string }) {
  const [toC1, toC2, toH1] = KNOWLEDGE.pulses;
  const morph = useCue(S.knowledge, toC1.lands);
  const struck = useCue(S.knowledge, toC2.lands);
  const weakened = useCue(S.knowledge, toH1.lands);
  const weakest = useCue(S.knowledge, KNOWLEDGE.weakest);
  const row = CLAIMS.find((item) => item.id === id);
  const hit =
    (id === "c1" && morph !== "hidden") ||
    (id === "c2" && struck !== "hidden") ||
    (id === "h1" && weakened !== "hidden");
  const fresh =
    (id === "c1" && morph === "live") ||
    (id === "c2" && struck === "live") ||
    (id === "h1" && weakened === "live");
  const text = id === "c1" && morph !== "hidden" ? "C1 · Made 36 of 57" : (SHORT[id] ?? label);
  const role = row?.meta.role;
  const lab = row?.from === "lab";
  return (
    <g
      className={`bb-gnode-body${hit ? ` is-hit hit-${id}` : ""}${role ? ` role-${role}` : ""}${lab ? " is-lab" : ""}${row?.paper === "p-alab" ? " is-alab" : ""}`}
    >
      {fresh ? (
        <motion.circle
          className="bb-ring"
          r={kind === "paper" ? 22 : 12}
          initial={{ scale: 0.6, opacity: 0.9 }}
          animate={{ scale: 3, opacity: 0 }}
          transition={{ duration: 0.9, ease: "easeOut" }}
        />
      ) : null}
      <circle className="bb-dot" r={kind === "paper" ? 18 : id === "c1" || id === "c2" ? 11 : 8} />
      {kind === "paper" ? (
        <text className="bb-glabel bb-glabel-paper" y={36} textAnchor="middle">
          {label}
        </text>
      ) : (
        <text
          className={`bb-glabel${id === "c2" && struck !== "hidden" ? " is-struck" : ""}`}
          y={-18}
          textAnchor="middle"
        >
          {text}
        </text>
      )}
      {id === "c2" && struck !== "hidden" ? (
        <motion.g
          initial={struck === "past" ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
        >
          <rect className="bb-weakest" x={-46} y={16} width={92} height={24} rx={12} />
          <text className="bb-weakest-text" y={32} textAnchor="middle">
            Contested
          </text>
        </motion.g>
      ) : null}
      {id === "h1" && weakest !== "hidden" ? (
        <motion.g
          initial={weakest === "past" ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
        >
          <rect className="bb-weakest" x={-52} y={16} width={104} height={24} rx={12} />
          <text className="bb-weakest-text" y={32} textAnchor="middle">
            Weakest link
          </text>
        </motion.g>
      ) : null}
    </g>
  );
}
