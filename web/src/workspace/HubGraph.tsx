import type { ChannelTopology, TopologyMode } from "@lilac/core/protocol";
import { applyMode, cutLink, toggleLink, visibleLinks } from "@lilac/core/topology";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { PaneControls } from "../shell/pane-slot";
import { themeColor } from "../theme-color";
import type { HubFlow, HubLink, HubMember, HubNode, HubSubagent } from "./hub-graph";
import { FLOW_MS, layoutHub, linkPath, speechEdges } from "./hub-graph";
import {
  fitViewBox,
  panViewBox,
  type ViewBox,
  viewBoxAttr,
  wheelZoomFactor,
  zoomViewBoxAt,
} from "./hub-graph-viewport";

const LAYOUTS: ReadonlyArray<readonly [TopologyMode, string]> = [
  ["central", "Central"],
  ["full", "Full"],
  ["custom", "Custom"],
];

/**
 * The channel as a graph. The coordinator stays in the center. Lines are who may talk:
 * a star, a mesh, or the links the user drew. A click on a disc still picks the addressee.
 * The latest conversations stay drawn as beads flowing from sender to receiver, fading with age.
 */
export function HubGraph({
  members,
  subagents,
  addressees,
  flows,
  topology,
  onTopology,
  links,
  onSelectMember,
  onSelectSubagent,
  onOpenActivity,
}: {
  members: HubMember[];
  subagents: HubSubagent[];
  /** Roster names the next message will reach. The dotted ring is this set. */
  addressees: string[];
  flows: HubFlow[];
  /** Who may @ whom. The segmented control writes a new one. */
  topology: ChannelTopology;
  onTopology?: (next: ChannelTopology) => void;
  /** Recent messages between members, newest first. Each is a flow that fades with its rank. */
  links: HubLink[];
  onSelectMember: (name: string, event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => void;
  onSelectSubagent: (id: string) => void;
  /** Working agents only. A click on the node selects; this opens the live detail. */
  onOpenActivity?: (name: string) => void;
}) {
  const layout = useMemo(() => layoutHub(members, subagents), [members, subagents]);
  const roster = useMemo(
    () => members.map((member) => ({ name: member.name, coordinator: member.coordinator })),
    [members],
  );
  // Allowed speech only. Subagent spokes stay on the layout and are not a conversation.
  const speech = useMemo(
    () => speechEdges(layout.nodes, visibleLinks(topology, roster)),
    [layout.nodes, roster, topology],
  );
  const svgRef = useRef<SVGSVGElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ x: number; y: number; role: string }>();
  const [viewBox, setViewBox] = useState<ViewBox | null>(null);
  const panRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);
  const skipClickRef = useRef(false);
  // Custom mode: a handle click arms a link. The next handle completes it. Escape cancels.
  const [arm, setArm] = useState<string | null>(null);
  const [rubber, setRubber] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const dragRef = useRef<{ from: string; pointerId: number; x: number; y: number; moved: boolean } | null>(
    null,
  );

  // First paint fits the graph; later roster updates keep pan/zoom.
  useLayoutEffect(() => {
    if (viewBox === null) setViewBox(fitViewBox(layout));
  }, [layout, viewBox]);

  // Arrow keys move the check. Keep focus on the mode that is now selected.
  useEffect(() => {
    const root = rootRef.current;
    const active = document.activeElement;
    if (!root || !active || !root.contains(active) || !active.closest(".hub-topology")) return;
    root.querySelector<HTMLButtonElement>(`.hub-topology button[data-layout="${topology.mode}"]`)?.focus();
  }, [topology.mode]);

  // Escape drops an armed link from anywhere in the window.
  useEffect(() => {
    if (!arm) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setArm(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [arm]);

  const applyViewBox = useCallback((next: ViewBox) => setViewBox(next), []);

  const pointerAt = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0.5, y: 0.5, w: 1, h: 1 };
    const rect = svg.getBoundingClientRect();
    return {
      x: rect.width > 0 ? (clientX - rect.left) / rect.width : 0.5,
      y: rect.height > 0 ? (clientY - rect.top) / rect.height : 0.5,
      w: rect.width,
      h: rect.height,
    };
  }, []);

  const onWheel = useCallback(
    (event: React.WheelEvent) => {
      if (!viewBox) return;
      event.preventDefault();
      event.stopPropagation();
      const at = pointerAt(event.clientX, event.clientY);
      const factor = wheelZoomFactor(event.deltaY);
      applyViewBox(zoomViewBoxAt(viewBox, layout, at, factor));
    },
    [applyViewBox, layout, pointerAt, viewBox],
  );

  const onPointerDown = useCallback((event: React.PointerEvent) => {
    if (event.button !== 0) return;
    const target = event.target as Element;
    // A new press starts clean. A drag earlier must not swallow this click.
    skipClickRef.current = false;
    // A press on a node is a click, not a pan. Capturing the pointer would redirect that click to the SVG.
    if (target.closest(".hub-graph-controls, .hub-topology, .edge-speak, .hub-handle, .node")) return;
    panRef.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
  }, []);

  const onPointerMove = useCallback(
    (event: React.PointerEvent) => {
      const pan = panRef.current;
      if (!pan || pan.pointerId !== event.pointerId) return;
      const dx = event.clientX - pan.x;
      const dy = event.clientY - pan.y;
      if (Math.hypot(dx, dy) > 3) skipClickRef.current = true;
      const at = pointerAt(event.clientX, event.clientY);
      setViewBox((current) =>
        current ? panViewBox(current, layout, { x: dx, y: dy }, { w: at.w, h: at.h }) : current,
      );
      panRef.current = { ...pan, x: event.clientX, y: event.clientY };
    },
    [layout, pointerAt],
  );

  const onPointerUp = useCallback((event: React.PointerEvent) => {
    if (panRef.current?.pointerId !== event.pointerId) return;
    panRef.current = null;
    (event.currentTarget as Element).releasePointerCapture(event.pointerId);
  }, []);

  const zoomStep = useCallback(
    (factor: number) => {
      setViewBox((current) =>
        current ? zoomViewBoxAt(current, layout, { x: 0.5, y: 0.5 }, factor) : current,
      );
    },
    [layout],
  );

  const onFit = useCallback(() => applyViewBox(fitViewBox(layout)), [applyViewBox, layout]);

  const onDoubleClick = useCallback(
    (event: React.MouseEvent) => {
      if ((event.target as Element).closest(".hub-graph-controls, .hub-topology")) return;
      onFit();
    },
    [onFit],
  );

  // The window drops the dot after FLOW_MS, so the travel lasts that long too.
  const flowDur = `${FLOW_MS / 1000}s`;
  const vb = viewBox ? viewBoxAttr(viewBox) : viewBoxAttr(fitViewBox(layout));

  const box = viewBox ?? fitViewBox(layout);
  // Screen pixels → layout units. The matrix includes the viewBox letterbox.
  // A width/height fraction misses when the pane is taller than the graph, and the drop lands short.
  const pointAt = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    const screen = svg?.getScreenCTM();
    if (!svg || !screen) return { x: box.x, y: box.y };
    const local = new DOMPoint(clientX, clientY).matrixTransform(screen.inverse());
    return { x: local.x, y: local.y };
  };
  const memberAt = (x: number, y: number) => {
    for (const node of layout.nodes) {
      if (node.kind === "subagent") continue;
      if (Math.hypot(node.x - x, node.y - y) <= node.r + 12) return node.key;
    }
    return undefined;
  };
  const publish = (next: ChannelTopology) => onTopology?.(next);
  const chooseMode = (mode: TopologyMode) => {
    if (!onTopology) return;
    publish(applyMode(topology, mode, roster));
  };
  const cut = (from: string, to: string) => {
    if (topology.mode !== "custom" || !onTopology) return;
    publish({ mode: "custom", links: cutLink(topology.links, from, to) });
  };
  const join = (from: string, to: string, directed: boolean) => {
    if (!onTopology || from === to) return;
    publish({ mode: "custom", links: toggleLink(topology.links, from, to, directed) });
    setArm(null);
  };
  // A drag from a handle drops the link on whichever disc it lands on. A click arms the keyboard path.
  const onHandleDown = (event: React.PointerEvent, name: string, x: number, y: number) => {
    event.stopPropagation();
    event.preventDefault();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    dragRef.current = {
      from: name,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      moved: false,
    };
    setRubber({ x1: x, y1: y, x2: x, y2: y });
  };
  const onHandleMove = (event: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 4) drag.moved = true;
    const at = pointAt(event.clientX, event.clientY);
    setRubber((current) => (current ? { ...current, x2: at.x, y2: at.y } : current));
  };
  const onHandleUp = (event: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setRubber(null);
    if (!drag.moved) return;
    skipClickRef.current = true;
    const at = pointAt(event.clientX, event.clientY);
    const hit = memberAt(at.x, at.y);
    if (hit) join(drag.from, hit, event.altKey);
  };

  const showTip = (event: React.PointerEvent, name: string, role: string) => {
    const root = rootRef.current?.getBoundingClientRect();
    // A role that only repeats the name adds nothing.
    if (!root || !role || role === name) return;
    setTip({ x: event.clientX - root.left + 10, y: event.clientY - root.top - 36, role });
  };

  return (
    <div className={arm ? "hub-graph linking" : "hub-graph"} ref={rootRef}>
      {tip ? (
        <div className="hub-tip" style={{ left: tip.x, top: tip.y }} role="tooltip">
          {tip.role}
        </div>
      ) : null}
      <PaneControls>
        <div
          className="hub-topology"
          role="radiogroup"
          aria-label="Who can talk"
          onKeyDown={(event) => {
            const order = LAYOUTS.map(([mode]) => mode);
            const index = Math.max(0, order.indexOf(topology.mode));
            const next =
              event.key === "ArrowRight" || event.key === "ArrowDown"
                ? order[(index + 1) % order.length]
                : event.key === "ArrowLeft" || event.key === "ArrowUp"
                  ? order[(index - 1 + order.length) % order.length]
                  : undefined;
            if (!next) return;
            event.preventDefault();
            chooseMode(next);
          }}
        >
          {LAYOUTS.map(([mode, label]) => (
            // A segmented control is one bar. A stack of radio inputs would not sit on a hairline.
            // biome-ignore lint/a11y/useSemanticElements: segmented control, not a form radio
            <button
              key={mode}
              type="button"
              role="radio"
              data-layout={mode}
              aria-checked={topology.mode === mode}
              tabIndex={topology.mode === mode ? 0 : -1}
              disabled={!onTopology}
              onClick={() => chooseMode(mode)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="hub-graph-controls" role="toolbar" aria-label="Graph zoom">
          <button type="button" className="hub-graph-btn" aria-label="Zoom in" onClick={() => zoomStep(1.2)}>
            +
          </button>
          <button
            type="button"
            className="hub-graph-btn"
            aria-label="Zoom out"
            onClick={() => zoomStep(1 / 1.2)}
          >
            −
          </button>
          <button type="button" className="hub-graph-btn" aria-label="Fit graph" onClick={onFit}>
            fit
          </button>
        </div>
      </PaneControls>
      <svg
        ref={svgRef}
        viewBox={vb}
        className="hub-graph-svg"
        data-own-zoom
        aria-label="Agent channel"
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={onDoubleClick}
      >
        <defs>
          <marker
            id="hub-arrow"
            viewBox="0 0 8 8"
            refX="7"
            refY="4"
            markerWidth="5"
            markerHeight="5"
            orient="auto"
          >
            <path d="M1 1 L7 4 L1 7" fill="none" stroke="var(--text)" strokeWidth="1.2" />
          </marker>
        </defs>
        {layout.edges
          .filter((edge) => edge.sub)
          .map((edge) => (
            <line key={edge.key} className="edge sub" x1={edge.x1} y1={edge.y1} x2={edge.x2} y2={edge.y2} />
          ))}
        {speech.map((edge) =>
          topology.mode === "custom" ? (
            // biome-ignore lint/a11y/useSemanticElements: an SVG group cannot be a <button>
            <g
              key={edge.key}
              className="edge-speak"
              role="button"
              tabIndex={0}
              aria-label={`Cut link between ${edge.from} and ${edge.to}`}
              onClick={(event) => {
                event.stopPropagation();
                cut(edge.from, edge.to);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                cut(edge.from, edge.to);
              }}
            >
              <line className="edge hit" x1={edge.x1} y1={edge.y1} x2={edge.x2} y2={edge.y2} />
              <line
                className={edge.directed ? "edge speak directed" : "edge speak"}
                x1={edge.x1}
                y1={edge.y1}
                x2={edge.x2}
                y2={edge.y2}
                markerEnd={edge.directed ? "url(#hub-arrow)" : undefined}
              />
            </g>
          ) : (
            <line
              key={edge.key}
              className={edge.directed ? "edge speak directed" : "edge speak"}
              x1={edge.x1}
              y1={edge.y1}
              x2={edge.x2}
              y2={edge.y2}
              markerEnd={edge.directed ? "url(#hub-arrow)" : undefined}
            />
          ),
        )}
        {rubber ? (
          <line className="edge rubber" x1={rubber.x1} y1={rubber.y1} x2={rubber.x2} y2={rubber.y2} />
        ) : null}
        {links.map((link) => {
          const from = layout.nodes.find((node) => node.key === link.from);
          const to = layout.nodes.find((node) => node.key === link.to);
          if (!from || !to) return null;
          // Beads flow from sender to receiver. Opposite directions run in side-by-side lanes.
          // Worker to worker also arcs outward, past the hub.
          const bend = from.kind === "coordinator" || to.kind === "coordinator" ? 0 : 60;
          return (
            <path
              key={link.key}
              className="hub-link"
              d={linkPath(from, to, 3, bend)}
              style={{ stroke: themeColor(link.color), opacity: Math.max(0.25, 1 - link.rank * 0.18) }}
            />
          );
        })}
        {flows.map((flow) => {
          const edge = speech.find(
            (item) =>
              (item.from === flow.from && item.to === flow.to) ||
              (item.from === flow.to && item.to === flow.from),
          );
          if (!edge) return null;
          const forward = edge.from === flow.from;
          const d = `M${forward ? edge.x1 : edge.x2} ${forward ? edge.y1 : edge.y2} L${forward ? edge.x2 : edge.x1} ${forward ? edge.y2 : edge.y1}`;
          return (
            <circle key={flow.id} r="3.5" fill={themeColor(flow.color)} className="hub-flow">
              <animateMotion dur={flowDur} repeatCount="1" path={d} />
            </circle>
          );
        })}
        {layout.nodes.map((node) => {
          const addressed = node.kind !== "subagent" && addressees.includes(node.key);
          const choose = (event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => {
            if (skipClickRef.current) return;
            if (node.kind === "subagent") onSelectSubagent(node.key);
            else onSelectMember(node.key, event);
          };
          const ink = themeColor(node.color);
          return (
            // biome-ignore lint/a11y/useSemanticElements: an SVG group cannot be a <button>
            <g
              key={node.key}
              className={[
                "node",
                node.kind === "subagent" ? "plain" : "member",
                node.active ? "active" : "",
                addressed ? "addressed" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              role="button"
              tabIndex={0}
              aria-pressed={node.kind === "subagent" ? undefined : addressed}
              aria-label={nodeCaption(node)}
              onClick={(event) => choose(event)}
              onDoubleClick={(event) => {
                event.stopPropagation();
                if (node.kind !== "subagent" && node.active) onOpenActivity?.(node.key);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                choose(event);
              }}
              onPointerEnter={
                node.kind === "subagent" ? undefined : (event) => showTip(event, node.key, node.role)
              }
              onPointerLeave={node.kind === "subagent" ? undefined : () => setTip(undefined)}
            >
              <circle className="hit" cx={node.x} cy={node.y} r={Math.max(node.r + 8, 14)} />
              {node.kind === "coordinator" ? (
                <circle className="hub-ring" cx={node.x} cy={node.y} r={node.r + 4} style={{ stroke: ink }} />
              ) : null}
              {addressed ? (
                <circle className="halo" cx={node.x} cy={node.y} r={node.r + 8} style={{ stroke: ink }} />
              ) : null}
              <circle
                className="mark"
                cx={node.x}
                cy={node.y}
                r={node.r}
                style={node.kind === "subagent" ? undefined : { fill: ink, stroke: ink }}
              />
              {node.kind !== "subagent" && node.active ? (
                <circle
                  className="work-dot"
                  cx={node.x + node.r * 0.62}
                  cy={node.y + node.r * 0.62}
                  r={2.4}
                />
              ) : null}
              {node.lines.length > 0 ? (
                <text x={node.lx} y={node.ly} textAnchor={node.anchor}>
                  {node.lines.map((line, index) => (
                    <tspan
                      key={line.id}
                      x={node.lx}
                      dy={index === 0 ? 0 : 12}
                      className={node.kind === "coordinator" && line.id === "name" ? "name lead" : line.id}
                    >
                      {line.text}
                    </tspan>
                  ))}
                </text>
              ) : null}
              {topology.mode === "custom" && node.kind !== "subagent" ? (
                // biome-ignore lint/a11y/useSemanticElements: an SVG group cannot be a <button>
                <g
                  className="hub-handle"
                  role="button"
                  tabIndex={0}
                  aria-pressed={arm === node.key}
                  aria-label={arm && arm !== node.key ? `Link ${arm} to ${node.key}` : `Link ${node.key}`}
                  onPointerDown={(event) => onHandleDown(event, node.key, node.x + node.r, node.y)}
                  onPointerMove={onHandleMove}
                  onPointerUp={onHandleUp}
                  onPointerCancel={onHandleUp}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (skipClickRef.current) {
                      skipClickRef.current = false;
                      return;
                    }
                    if (arm && arm !== node.key) join(arm, node.key, event.altKey);
                    else setArm((current) => (current === node.key ? null : node.key));
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      event.stopPropagation();
                      setArm(null);
                      return;
                    }
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    event.stopPropagation();
                    if (arm && arm !== node.key) join(arm, node.key, event.altKey);
                    else setArm((current) => (current === node.key ? null : node.key));
                  }}
                >
                  {/* The visible dot stays small. The transparent disc is the grab target. */}
                  <circle className="hit" cx={node.x + node.r} cy={node.y} r={8} />
                  <circle cx={node.x + node.r} cy={node.y} r={3.5} />
                </g>
              ) : null}
              {node.kind !== "subagent" && node.active ? (
                // biome-ignore lint/a11y/useSemanticElements: an SVG group cannot be a <button>
                <g
                  className="hub-detail"
                  role="button"
                  tabIndex={0}
                  aria-label={`Details for ${node.key}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onOpenActivity?.(node.key);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    event.stopPropagation();
                    onOpenActivity?.(node.key);
                  }}
                >
                  <circle cx={node.x + node.r * 0.75} cy={node.y - node.r * 0.75} r={6} />
                  <text x={node.x + node.r * 0.75} y={node.y - node.r * 0.75 + 3} textAnchor="middle">
                    i
                  </text>
                </g>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** Name and harness, with the role between them when it is a different word. */
function nodeCaption(node: HubNode) {
  const parts = node.lines.map((line) => line.text);
  if (node.role && !parts.includes(node.role)) parts.splice(1, 0, node.role);
  return parts.join(", ");
}
