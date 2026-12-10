/**
 * A line from a point in the chat to the passage it came from: the newest claim or check while Blackboard
 * works, and any source chip while it is pointed at. Ends are read every frame, so the line follows both the
 * channel and the PDF as they scroll.
 */

import { motion } from "motion/react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Tone } from "./a-lab/paper";

let hovered: { id: string; passage: string; tone: Tone } | undefined;
const listeners = new Set<() => void>();

export const hover = {
  set(next: typeof hovered) {
    hovered = next;
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

const useHovered = () => useSyncExternalStore(hover.subscribe, () => hovered);

type Link = { id: string; passage: string; tone: Tone };

export function Connectors({ live }: { live?: Link }) {
  const pointed = useHovered();
  const lines = [live, pointed && pointed.id !== live?.id ? pointed : undefined].filter(
    (item): item is Link => Boolean(item),
  );
  return (
    <svg className="bb-connectors" aria-hidden="true">
      {lines.map((line) => (
        <Line
          key={`${line.id}-${line.passage}`}
          id={line.id}
          passage={line.passage}
          tone={line.tone}
          // The live line waits for the PDF to arrive at its passage.
          delay={line === live ? 0.45 : 0}
        />
      ))}
    </svg>
  );
}

function Line({ id, passage, tone, delay }: { id: string; passage: string; tone: Tone; delay: number }) {
  const path = useRef<SVGPathElement>(null);
  const ends = useRef<SVGGElement>(null);
  const start = useRef<SVGCircleElement>(null);
  const end = useRef<SVGCircleElement>(null);

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const from = document.querySelector(`[data-src="${id}"]`)?.getBoundingClientRect();
      const to = document.querySelector(`[data-passage="${passage}"]`)?.getBoundingClientRect();
      const pane = document.querySelector("[data-pdf-pane]")?.getBoundingClientRect();
      const channel = document.querySelector("[data-channel-scroll]")?.getBoundingClientRect();
      const element = path.current;
      if (!element || !ends.current) return;
      const visible =
        from &&
        to &&
        pane &&
        channel &&
        from.height > 0 &&
        to.bottom > pane.top + 4 &&
        to.top < pane.bottom - 4 &&
        from.bottom > channel.top &&
        from.top < channel.bottom;
      element.style.opacity = visible ? "1" : "0";
      ends.current.style.opacity = visible ? "1" : "0";
      if (!visible) return;
      const x1 = from.right + 6;
      const y1 = from.top + from.height / 2;
      const x2 = to.left - 6;
      const y2 = to.top + Math.min(to.height, 14) / 2;
      const bend = Math.max(60, (x2 - x1) * 0.5);
      element.setAttribute("d", `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`);
      start.current?.setAttribute("cx", String(x1));
      start.current?.setAttribute("cy", String(y1));
      end.current?.setAttribute("cx", String(x2));
      end.current?.setAttribute("cy", String(y2));
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [id, passage]);

  return (
    <g className={`bb-connector tone-${tone}`}>
      <motion.path
        ref={path}
        d="M 0 0"
        fill="none"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ delay, duration: 0.55, ease: [0.3, 0.7, 0.2, 1] }}
      />
      <g ref={ends}>
        <circle ref={start} r={3.5} />
        <motion.circle
          ref={end}
          r={4.5}
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ delay: delay + 0.45, type: "spring", stiffness: 420, damping: 18 }}
        />
      </g>
    </g>
  );
}

/** Props for a source chip, so pointing at it links its passage. */
export function sourceProps(id: string, passage: string, tone: Tone) {
  return {
    "data-src": id,
    onPointerEnter: () => hover.set({ id, passage, tone }),
    onPointerLeave: () => hover.set(undefined),
  };
}
