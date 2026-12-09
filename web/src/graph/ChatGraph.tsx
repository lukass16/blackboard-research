import { layoutTimeline, type Timeline } from "@lilac/core/graph";
import { type GraphFile, graphLabel } from "@lilac/core/protocol";
import { useEffect, useMemo, useState } from "react";
import { useApp } from "../workspace/app-context";
import { type ViewBox, viewBoxAttr } from "../workspace/hub-graph-viewport";
import { TimelineDrawing } from "./Timeline";
import { showGraph } from "./use-graph";

// The card's picture is this many screen pixels wide, so `unit` keeps dots and words readable at any zoom.
const CARD_PX = 340;
// Room around the pointed-at rows, and the least the card shows, in layout units.
const PAD = 64;
const MIN_W = 320;
const MIN_H = 110;

/** The part of the timeline the card shows: the rows pointed at with some room, or the whole graph. */
export function cardView(timeline: Timeline, focus: ReadonlySet<string>): ViewBox {
  const whole = { x: 0, y: 0, w: timeline.width, h: timeline.height };
  const nodes = timeline.nodes.filter((node) => focus.has(node.id));
  if (nodes.length === 0) return whole;
  const span = (values: number[], min: number, max: number) => {
    const low = Math.min(...values) - PAD;
    const high = Math.max(...values) + PAD;
    const size = Math.min(max, Math.max(min, high - low));
    // Keep the middle where it was, then slide back inside the picture.
    return [Math.max(0, Math.min(max - size, (low + high) / 2 - size / 2)), size] as const;
  };
  const [x, w] = span(
    nodes.map((node) => node.x),
    MIN_W,
    timeline.width,
  );
  const [y, h] = span(
    nodes.map((node) => node.y),
    MIN_H,
    timeline.height,
  );
  return { x, y, w, h };
}

/** What a click on a shown graph does, in either chat: open the Knowledge window on its rows. */
export function useOpenGraph(graph: { name: string; rows: string[] }) {
  const { openWindow } = useApp();
  return () => {
    showGraph(graph.name, graph.rows);
    openWindow({ kind: "knowledge" });
  };
}

/**
 * A graph an agent shows in the chat: the timeline in the agent's color, the rows it points at ringed
 * and named, the rest dimmed. A click opens the Knowledge window on those rows.
 */
export function ChatGraph({ graph }: { graph: { name: string; rows: string[] } }) {
  const { core } = useApp();
  const open = useOpenGraph(graph);
  const [file, setFile] = useState<GraphFile>();
  useEffect(() => {
    core?.call("graphs/read", { name: graph.name }).then(setFile, () => setFile(undefined));
  }, [core, graph.name]);

  const focus = useMemo(() => new Set(graph.rows), [graph.rows]);
  const timeline = useMemo(() => file && layoutTimeline(file), [file]);
  if (!timeline) return null;

  const view = cardView(timeline, focus);
  const pointed = timeline.nodes.filter((node) => focus.has(node.id));
  // With nothing pointed at, the whole graph shows in full.
  const shown = new Set((pointed.length ? pointed : timeline.nodes).map((node) => node.id));
  return (
    <button type="button" className="chat-graph" onClick={open}>
      <span className="chat-graph-head">
        <span className="channel-dot" aria-hidden="true" />
        <span className="chat-graph-name">{graphLabel(graph.name)}</span>
        <span className="chat-graph-note">
          {pointed.length ? `${pointed.length} ${pointed.length === 1 ? "row" : "rows"}` : "Open"}
        </span>
      </span>
      <svg
        className="chat-graph-svg"
        role="img"
        aria-label={`Timeline of ${graphLabel(graph.name)}`}
        viewBox={viewBoxAttr(view)}
        preserveAspectRatio="xMidYMid meet"
      >
        <TimelineDrawing
          timeline={timeline}
          shown={shown}
          focus={focus}
          labelled={pointed}
          nameAll={false}
          compact
          unit={Math.max(1, view.w / CARD_PX)}
        />
      </svg>
    </button>
  );
}
