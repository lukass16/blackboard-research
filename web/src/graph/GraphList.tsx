import { type GraphSummary, graphLabel, isPersonalGraph } from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import type { Core } from "../core";
import { useApp } from "../workspace/app-context";
import { openOnSite } from "./GraphWindow";
import { showGraph } from "./use-graph";

/** The project's graphs, live: the same list the Knowledge window and the agent picker read. */
export function useGraphList(core: Core | undefined) {
  const [graphs, setGraphs] = useState<GraphSummary[]>([]);
  useEffect(() => {
    if (!core) return;
    let live = true;
    const list = () =>
      core.call("graphs/list").then(
        (next) => live && setGraphs(next),
        () => {},
      );
    void list();
    const off = core.on("graphs/changed", () => void list());
    return () => {
      live = false;
      off();
    };
  }, [core]);
  return graphs;
}

/** Project view section: each graph with a way into the app's viewer and out to the site's. */
export function GraphList() {
  const { core, openWindow } = useApp();
  const graphs = useGraphList(core);
  if (graphs.length === 0) return null;
  return (
    <section className="project-section graph-list">
      <h2>Knowledge graphs</h2>
      {graphs.map((graph) => (
        <div key={graph.name} className="graph-list-row">
          <span className="graph-list-name">{graphLabel(graph.name)}</span>
          {isPersonalGraph(graph.name) ? <span className="graph-scope-tag">personal</span> : null}
          <span className="graph-list-count">{graph.items} rows</span>
          <button
            type="button"
            className="timeline-button"
            onClick={() => {
              showGraph(graph.name);
              openWindow({ kind: "knowledge" });
            }}
          >
            Open
          </button>
          <button type="button" className="timeline-button" onClick={() => void openOnSite(core, graph.name)}>
            Open on site
          </button>
        </div>
      ))}
    </section>
  );
}
