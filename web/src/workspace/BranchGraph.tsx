import { useState } from "react";
import { layoutTree, type TreeNode, type TreeSpec } from "./tree-layout";

/**
 * Nodes on curved branches, flowing top to bottom. The sidebar shows it compact (hover for the
 * name); main tabs show it with captions. `active` is where you are, `live` pulses what is working,
 * and `arrows` marks edges as hand-offs (delegation). Clicking a node calls `onSelect` with it.
 */
export function BranchGraph({
  specs,
  label,
  active,
  live,
  captions = false,
  arrows = false,
  onSelect,
}: {
  specs: TreeSpec[];
  label: string;
  active?: string;
  live?: Set<string>;
  captions?: boolean;
  arrows?: boolean;
  onSelect?: (node: TreeNode) => void;
}) {
  const [hovered, setHovered] = useState<string>();
  const layout = layoutTree(specs, captions);
  // The line under a compact graph: the hovered node, else the active one.
  const shown = layout.nodes.find((node) => node.key === (hovered ?? active));

  return (
    <div className={captions ? "branch-graph full" : "branch-graph"}>
      <svg
        className="graph"
        width="100%"
        // Compact graphs may grow a little to fill the sidebar; full ones stay at natural size.
        style={{ maxWidth: layout.width * (captions ? 1 : 1.6) }}
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        role="img"
        aria-label={label}
      >
        <defs>
          <marker
            id="branch-arrow"
            viewBox="0 0 8 8"
            refX="7"
            refY="4"
            markerWidth="7"
            markerHeight="7"
            orient="auto"
          >
            <path d="M1 1 7 4 1 7" fill="none" stroke="var(--muted)" strokeWidth="1.2" />
          </marker>
        </defs>
        {layout.edges.map((edge) => (
          <path
            key={edge.key}
            d={edge.d}
            className={edge.to === active ? "edge on" : "edge"}
            markerEnd={arrows ? "url(#branch-arrow)" : undefined}
          />
        ))}
        {layout.nodes.map((node) => {
          const className = [
            "node",
            node.filled ? "settled" : "",
            node.dashed ? "abandoned" : "",
            node.mark ?? "",
            node.key === active ? "active" : "",
            live?.has(node.key) ? "live" : "",
          ]
            .filter(Boolean)
            .join(" ");
          const body = (
            <>
              <title>{node.title}</title>
              <circle className="hit" cx={node.x} cy={node.y} r={Math.max(node.r + 8, 14)} />
              {node.key === active ? (
                <circle className="halo" cx={node.x} cy={node.y} r={node.r + 5} />
              ) : null}
              <circle className="mark" cx={node.x} cy={node.y} r={node.r} />
              {node.lines.length > 0 ? (
                <text x={node.x} y={node.y + node.r + 15} textAnchor="middle">
                  {node.lines.map((line, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: the lines are static
                    <tspan key={index} x={node.x} dy={index === 0 ? 0 : 13}>
                      {line}
                    </tspan>
                  ))}
                </text>
              ) : null}
            </>
          );
          return onSelect ? (
            // biome-ignore lint/a11y/useSemanticElements: an SVG group cannot be a <button>
            <g
              key={node.key}
              className={className}
              role="button"
              tabIndex={0}
              onClick={() => onSelect(node)}
              onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && onSelect(node)}
              onMouseEnter={() => setHovered(node.key)}
              onMouseLeave={() => setHovered(undefined)}
            >
              {body}
            </g>
          ) : (
            <g key={node.key} className={className}>
              {body}
            </g>
          );
        })}
      </svg>
      {captions ? null : <p className="branch-caption">{shown?.title ?? "\u00a0"}</p>}
    </div>
  );
}
