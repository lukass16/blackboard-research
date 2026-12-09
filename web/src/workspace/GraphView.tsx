import type { ResearchGraph } from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import type { Core } from "../core";
import { Empty } from "../shell/Empty";
import { type GraphNode, layoutGraph } from "./graph-layout";

/** Questions with their tasks and findings, drawn from the git research tree. Click a node to open its question, scrolled to that item. */
export function GraphView({
  core,
  name,
  onOpenQuestion,
}: {
  core?: Core;
  name: string;
  onOpenQuestion: (id: string, item: string) => void;
}) {
  const [graph, setGraph] = useState<ResearchGraph>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!core) return;
    let cancelled = false;
    const load = () =>
      core.call("graph/read").then(
        (next) => {
          if (cancelled) return;
          setGraph(next);
          setError(undefined);
        },
        (reason: unknown) => {
          if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason));
        },
      );
    load();
    // An agent adding a task or finding redraws the graph while it works.
    const unsubscribe = core.on("questions/updated", () => void load());
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [core]);

  const layout = layoutGraph(graph?.questions ?? [], name);

  if (error) return <p className="document-empty">{error}</p>;
  if (!graph) return null;
  if (graph.questions.length === 0)
    return (
      <Empty
        icon="research"
        title="No questions yet"
        hint="Research questions the agent opens appear here."
      />
    );

  return (
    <div className="graph-view">
      <svg
        className="graph"
        width={layout.width}
        height={layout.height}
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        role="img"
        aria-label="Research graph"
      >
        {layout.edges.map((edge) => (
          <path
            key={edge.key}
            d={edge.d}
            className={`edge ${edge.kind}${edge.abandoned ? " abandoned" : ""}`}
          />
        ))}
        {layout.nodes.map((node) => (
          <Node key={node.key} node={node} onOpen={onOpenQuestion} />
        ))}
      </svg>
      <p className="graph-legend">
        <span>large: question</span>
        <span>medium: task</span>
        <span>small: finding</span>
        <span>filled: settled</span>
        <span>dashed: abandoned</span>
      </p>
    </div>
  );
}

function Node({ node, onOpen }: { node: GraphNode; onOpen: (id: string, item: string) => void }) {
  const open = () => onOpen(node.question, node.key);
  // Filled once the thing is settled: answered, done, accepted. Open work stays an outline.
  const settled = ["answered", "done", "accepted"].includes(node.state);
  const className = ["node", node.kind, settled ? "settled" : "", node.abandoned ? "abandoned" : ""]
    .filter(Boolean)
    .join(" ");
  const label = (
    <>
      <title>{`${node.kind} · ${node.state}${node.abandoned ? " · abandoned" : ""}\n${node.title}`}</title>
      <rect
        className="hit"
        x={node.x - 66}
        y={node.y - 14}
        width={132}
        height={node.r + 22 + node.lines.length * 13}
      />
      {/* The root is the project itself: a filled dot inside a ring. */}
      {node.kind === "root" ? <circle className="ring" cx={node.x} cy={node.y} r={node.r + 5} /> : null}
      <circle className="mark" cx={node.x} cy={node.y} r={node.r} />
      <text x={node.x} y={node.y + node.r + 15} textAnchor="middle">
        {node.lines.map((line, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the lines are static
          <tspan key={index} x={node.x} dy={index === 0 ? 0 : 13}>
            {line}
          </tspan>
        ))}
      </text>
    </>
  );
  // The root opens nothing; every other node opens its question.
  if (node.kind === "root") return <g className={`${className} settled`}>{label}</g>;
  return (
    // biome-ignore lint/a11y/useSemanticElements: an SVG group cannot be a <button>
    <g
      className={className}
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && open()}
    >
      {label}
    </g>
  );
}
