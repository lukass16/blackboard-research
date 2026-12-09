import { type GraphSummary, graphLabel } from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import type { Core } from "../core";
import { GraphBars } from "./GraphGallery";
import { useGraphList } from "./GraphList";

/** One graph an agent has, as a small tile: its name, how many rows, and when rows were added. */
export function GraphThumb({ graph }: { graph: GraphSummary }) {
  return (
    <li className="ctx-graph">
      <span className="ctx-graph-name">{graphLabel(graph.name)}</span>
      <span className="ctx-graph-rows">
        {graph.items} {graph.items === 1 ? "row" : "rows"}
      </span>
      <GraphBars counts={graph.timeline} />
    </li>
  );
}

/** The graphs this agent has (its profile's), as thumbnails. Nothing when it has none. */
export function AgentGraphs({ core, agent }: { core: Core; agent: string }) {
  const graphs = useGraphList(core);
  const [mine, setMine] = useState<string[]>([]);
  useEffect(() => {
    const load = () =>
      core.call("profiles/read", { agent }).then(
        (profile) => setMine(profile.graphs ?? []),
        () => {},
      );
    void load();
    return core.on("profiles/changed", (changed) => changed.agent === agent && void load());
  }, [core, agent]);

  const shown = graphs.filter((graph) => mine.includes(graph.name));
  if (shown.length === 0) return null;
  return (
    <section className="ctx-graphs" aria-label="Knowledge graphs">
      <h4 className="ctx-section">Knowledge graphs</h4>
      <ul className="ctx-graph-tiles">
        {shown.map((graph) => (
          <GraphThumb key={graph.name} graph={graph} />
        ))}
      </ul>
    </section>
  );
}
