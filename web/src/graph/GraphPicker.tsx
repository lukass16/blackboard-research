import { type GraphSummary, graphLabel, isPersonalGraph, type RosterMember } from "@lilac/core/protocol";
import { Icon } from "../shell/Icon";
import { Popover } from "../shell/Popover";
import { themeColor } from "../theme-color";

/**
 * A compact dropdown of every registered graph. The menu groups them: the project's, then the user's
 * personal ones (theirs alone, shared by all projects). Each row shows a dot per agent that has the graph.
 */
export function GraphPicker({
  graphs,
  name,
  pick,
  holdersOf,
}: {
  graphs: GraphSummary[];
  name?: string;
  pick: (name: string) => void;
  /** The agents that have a graph, for the dots in the menu. */
  holdersOf?: (graph: string) => readonly RosterMember[];
}) {
  const groups = [
    { label: "Project", graphs: graphs.filter((graph) => !isPersonalGraph(graph.name)) },
    { label: "Personal", graphs: graphs.filter((graph) => isPersonalGraph(graph.name)) },
  ].filter((group) => group.graphs.length > 0);
  return (
    <Popover
      label="Choose graph"
      className="graph-picker"
      trigger={
        <>
          <span className="graph-picker-name">{name ? graphLabel(name) : "Graph"}</span>
          <Icon name="chevronDown" size={12} />
        </>
      }
    >
      {(close) =>
        groups.map((group) => (
          <div key={group.label}>
            <div className="menu-group-label">{group.label}</div>
            {group.graphs.map((graph) => (
              <button
                key={graph.name}
                type="button"
                role="menuitemradio"
                aria-checked={graph.name === name}
                className={graph.name === name ? "header-menu-item on" : "header-menu-item"}
                onClick={() => {
                  close();
                  pick(graph.name);
                }}
              >
                {graphLabel(graph.name)}
                <span className="graph-picker-meta">
                  <span className="graph-agents-stack">
                    {holdersOf?.(graph.name).map((member) => (
                      <span
                        key={member.name}
                        className="graph-agent-dot"
                        title={member.name}
                        style={{ background: themeColor(member.color) }}
                      />
                    ))}
                  </span>
                  <span className="menu-item-meta">{graph.items}</span>
                </span>
              </button>
            ))}
          </div>
        ))
      }
    </Popover>
  );
}
