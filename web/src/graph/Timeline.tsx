import type { Timeline, TimelineEdge, TimelineNode } from "@lilac/core/graph";
import { useId } from "react";

// Strongest first. The legend and the picked row's label use these words.
export const LINK_ORDER: TimelineEdge["kind"][] = ["cites", "interface", "related"];

export const LINK_LABEL: Record<TimelineEdge["kind"], string> = {
  cites: "cites",
  interface: "same interface",
  related: "similar topic",
};

/** What a line says when its row is picked: the shared names, or the kind when there are none. A citation keeps its word. */
function linkCaption(edge: TimelineEdge): string {
  const names = [...(edge.interfaces ?? []), ...(edge.concepts ?? [])];
  const shared = names.length > 2 ? `${names.slice(0, 2).join(", ")} +${names.length - 2}` : names.join(", ");
  const word = LINK_LABEL[edge.kind];
  if (edge.kind === "cites" || !shared) return shared ? `${word} · ${shared}` : word;
  return shared;
}

/**
 * The drawing of a laid-out graph: lanes, edges, nodes and captions, as SVG parts to put inside an <svg>.
 * The Knowledge window wraps it in a canvas you pan and zoom, and the chat card wraps it small.
 * `unit` is how many layout units one screen pixel covers, so a card that shows a wide timeline in a
 * few hundred pixels still draws dots and words at a readable size.
 */
export function TimelineDrawing({
  timeline,
  shown,
  selected,
  focus,
  labelled,
  nameAll,
  compact = false,
  unit = 1,
  /** Kinds left out of the picture. The chat card passes none. */
  hidden,
  /** So a second picture on screen does not share one arrowhead. */
  markerId,
  onSelect,
  onHover,
}: {
  timeline: Timeline;
  /** Rows drawn in full; the others fade. */
  shown: ReadonlySet<string>;
  selected?: string;
  /** Rows someone pointed at: ringed in the agent's color. */
  focus?: ReadonlySet<string>;
  labelled: TimelineNode[];
  /** Every row is named, below its dot, in short. Otherwise captions sit above and run longer. */
  nameAll: boolean;
  /** No lane names: the card has no room for them. */
  compact?: boolean;
  unit?: number;
  hidden?: ReadonlySet<string>;
  markerId?: string;
  onSelect?: (id: string) => void;
  onHover?: (id?: string) => void;
}) {
  const generated = useId().replace(/:/g, "");
  const arrow = markerId ?? `cites-arrow-${generated}`;
  const arrowOn = `${arrow}-on`;
  // A hidden kind stays out of the picture. The legend still offers it.
  const edges = timeline.edges.filter((edge) => !hidden?.has(edge.kind));
  const at = new Map(timeline.nodes.map((node) => [node.id, node]));
  return (
    <>
      <defs>
        {/* A citation ends in an arrowhead at the cited row. The picked one uses the text color. */}
        {(
          [
            { id: arrow, on: false },
            { id: arrowOn, on: true },
          ] as const
        ).map(({ id, on }) => (
          <marker
            key={id}
            id={id}
            viewBox="0 0 24 10"
            refX="20"
            refY="5"
            markerWidth="24"
            markerHeight="10"
            markerUnits="userSpaceOnUse"
            orient="auto"
          >
            <path className="timeline-arrow" data-on={on || undefined} d="M0 1L9 5L0 9z" />
          </marker>
        ))}
      </defs>
      {timeline.lanes.map((lane) => (
        <g key={lane.tag ?? "untagged"}>
          <rect
            className="timeline-lane"
            x={0}
            y={lane.y}
            width={timeline.width}
            height={lane.height}
            rx={14 * unit}
          />
          {compact ? null : (
            <text className="timeline-lane-label" x={14} y={lane.y + lane.height / 2 + 4}>
              {lane.tag ?? "untagged"}
            </text>
          )}
        </g>
      ))}
      {edges.map((edge) => {
        const on = edge.from === selected || edge.to === selected;
        return (
          <path
            key={`${edge.kind}:${edge.from}:${edge.to}`}
            className="timeline-edge"
            data-kind={edge.kind}
            data-on={on || undefined}
            data-far={(selected && !on) || undefined}
            data-dim={!(shown.has(edge.from) && shown.has(edge.to)) || undefined}
            markerEnd={edge.kind === "cites" ? `url(#${on ? arrowOn : arrow})` : undefined}
            style={{ strokeWidth: unit }}
            d={edge.d}
          />
        );
      })}
      {timeline.nodes.map((node) => {
        const color = node.color || "var(--muted)";
        return (
          // biome-ignore lint/a11y/useSemanticElements: an SVG node cannot be a <button>
          // biome-ignore lint/a11y/noStaticElementInteractions: it is a button when `onSelect` is given
          // biome-ignore lint/a11y/useAriaPropsSupportedByRole: aria-pressed goes with that role
          <g
            key={node.id}
            className="timeline-node"
            data-selected={node.id === selected || undefined}
            role={onSelect ? "button" : undefined}
            tabIndex={onSelect ? 0 : undefined}
            aria-label={node.title}
            aria-pressed={onSelect ? node.id === selected : undefined}
            opacity={shown.has(node.id) ? undefined : 0.15}
            transform={`translate(${node.x} ${node.y})`}
            onClick={onSelect && (() => onSelect(node.id))}
            onKeyDown={onSelect && ((event) => event.key === "Enter" && onSelect(node.id))}
            onPointerEnter={onHover && (() => onHover(node.id))}
            onPointerLeave={onHover && (() => onHover(undefined))}
          >
            {onSelect ? <circle className="timeline-hit" r={14} /> : null}
            {node.frontier ? (
              <circle className="timeline-ring" r={11 * unit} style={{ strokeWidth: 1.5 * unit }} />
            ) : null}
            {focus?.has(node.id) ? (
              <circle className="timeline-focus" r={14 * unit} style={{ strokeWidth: 2 * unit }} />
            ) : null}
            <circle
              className="timeline-dot-node"
              r={6.5 * unit}
              stroke={color}
              fill={node.read ? color : "var(--pane)"}
              style={{ strokeWidth: 1.75 * unit }}
              data-read={node.read}
            />
          </g>
        );
      })}
      {/* The picked row's links say why, at their middle. */}
      {selected
        ? edges.flatMap((edge) => {
            if (edge.from !== selected && edge.to !== selected) return [];
            const [a, b] = [at.get(edge.from), at.get(edge.to)];
            if (!a || !b) return [];
            return (
              <text
                key={`label:${edge.kind}:${edge.from}:${edge.to}`}
                className="timeline-edge-label"
                data-kind={edge.kind}
                x={(a.x + b.x) / 2}
                y={(a.y + b.y) / 2 + 4 * unit}
                textAnchor="middle"
                style={{ fontSize: 11 * unit }}
              >
                {linkCaption(edge)}
              </text>
            );
          })
        : null}
      {labelled.map((node, index) => {
        // Captions of neighbours alternate above and below the row so they do not print over each other.
        const below = compact ? index % 2 === 1 : nameAll;
        const max = compact ? 28 : nameAll ? 26 : 44;
        return (
          <text
            key={node.id}
            className="timeline-caption"
            x={node.x}
            y={below ? node.y + 22 * unit : node.y - 18 * unit}
            textAnchor="middle"
            style={{ fontSize: 12 * unit, strokeWidth: 4 * unit }}
          >
            {node.title.length > max ? `${node.title.slice(0, max - 1)}…` : node.title}
          </text>
        );
      })}
    </>
  );
}
