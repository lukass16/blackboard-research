import {
  codeword,
  graphLabel,
  isPersonalGraph,
  type RosterMember,
  type TrackedTask,
} from "@lilac/core/protocol";
import { useCallback, useEffect, useState } from "react";
import type { Core } from "../core";
import { Icon } from "../shell/Icon";
import { Popover } from "../shell/Popover";
import { themeColor } from "../theme-color";
import { useGraphList } from "./GraphList";

/** Toggle `ref` in a list of graph refs. */
export const toggleGraph = (refs: readonly string[], ref: string) =>
  refs.includes(ref) ? refs.filter((item) => item !== ref) : [...refs, ref];

/**
 * Edit-agent field: the project's graphs and the user's personal ones as chips. A checked graph's context
 * goes to this agent only. Hidden when there is no graph.
 */
export function GraphAssign({
  core,
  selected,
  onChange,
}: {
  core?: Core;
  selected: readonly string[];
  onChange: (graphs: string[]) => void;
}) {
  const graphs = useGraphList(core);
  if (graphs.length === 0) return null;
  return (
    <section className="settings-field stacked">
      <span>Knowledge graphs</span>
      <span className="profile-chips">
        {graphs.map(({ name }) => (
          <button
            key={name}
            type="button"
            className="profile-chip"
            aria-pressed={selected.includes(name)}
            onClick={() => onChange(toggleGraph(selected, name))}
          >
            {graphLabel(name)}
            {isPersonalGraph(name) ? <span className="graph-scope-tag">personal</span> : null}
          </button>
        ))}
      </span>
    </section>
  );
}

/** Each agent's assigned graph refs, read once for every card or window that shows who has a graph, and kept current. */
export function useAssignedGraphs(core: Core | undefined, roster: readonly RosterMember[]) {
  // An agent not read yet is absent and shows off.
  const [assigned, setAssigned] = useState<Record<string, string[]>>({});
  const names = roster.map((member) => member.name).join();

  const load = useCallback(
    (agent: string) =>
      core?.call("profiles/read", { agent }).then(
        (profile) => setAssigned((current) => ({ ...current, [agent]: profile.graphs ?? [] })),
        () => {},
      ),
    [core],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: `names` stands for the roster
  useEffect(() => {
    for (const agent of names.split(",").filter(Boolean)) void load(agent);
    return core?.on("profiles/changed", ({ agent }) => void load(agent));
  }, [core, load, names]);

  // The profile file is the truth, so read it again before writing the one change.
  const toggle = async (agent: string, graph: string) => {
    if (!core) return;
    const profile = await core.call("profiles/read", { agent });
    await core.call("profiles/write", {
      agent,
      traits: profile.traits,
      skills: profile.skills,
      graphs: toggleGraph(profile.graphs ?? [], graph),
      body: profile.body,
      ...(profile.ste === undefined ? {} : { ste: profile.ste }),
    });
  };
  return { assigned, toggle };
}

/**
 * Who has a graph: a small stack of the assigned agents' dots. It opens a popover to toggle each agent.
 * It reads and writes the same profile file as the Edit agent field, and follows its changes.
 */
export function GraphAgents({
  roster,
  graph,
  assigned,
  onToggle,
}: {
  roster: readonly RosterMember[];
  graph: string;
  assigned: Record<string, string[]>;
  onToggle: (agent: string, graph: string) => void;
}) {
  const has = (agent: string) => assigned[agent]?.includes(graph) === true;
  const holders = roster.filter((member) => has(member.name));
  return (
    <Popover
      label="Agents with this graph"
      className="graph-agents"
      trigger={
        holders.length === 0 ? (
          <span className="graph-agents-none">No agents</span>
        ) : (
          <span className="graph-agents-stack">
            {holders.map((member) => (
              <span
                key={member.name}
                className="graph-agent-dot"
                title={member.name}
                style={{ background: themeColor(member.color) }}
              />
            ))}
          </span>
        )
      }
    >
      {() => (
        <>
          <div className="menu-group-label">Give this graph to</div>
          {roster.map((member) => (
            <button
              key={member.name}
              type="button"
              role="menuitemcheckbox"
              aria-checked={has(member.name)}
              className="header-menu-item"
              onClick={() => onToggle(member.name, graph)}
            >
              <span className="graph-agent-dot" style={{ background: themeColor(member.color) }} />
              {member.name}
              {has(member.name) ? <Icon name="check" size={12} /> : null}
            </button>
          ))}
        </>
      )}
    </Popover>
  );
}

/** The open Tasks that have a graph, as codewords. It opens a popover to hand the graph to a Task or take it back. */
export function GraphTasks({
  tasks,
  graph,
  onToggle,
}: {
  tasks: readonly TrackedTask[];
  graph: string;
  onToggle: (task: TrackedTask) => void;
}) {
  const open = tasks.filter((task) => !task.completedAt);
  const has = (task: TrackedTask) => task.graphs?.includes(graph) === true;
  const holders = open.filter(has);
  return (
    <Popover
      label="Tasks with this graph"
      className="graph-tasks"
      trigger={
        holders.length === 0 ? (
          <span className="graph-agents-none">No Tasks</span>
        ) : (
          <span className="graph-task-chips">
            {holders.map((task) => (
              <span key={task.code} className="graph-task-chip">
                {codeword(task.code)}
              </span>
            ))}
          </span>
        )
      }
    >
      {() =>
        open.length === 0 ? (
          <div className="menu-group-label">No open Tasks</div>
        ) : (
          <>
            <div className="menu-group-label">Give this graph to</div>
            {open.map((task) => (
              <button
                key={task.code}
                type="button"
                role="menuitemcheckbox"
                aria-checked={has(task)}
                className="header-menu-item"
                onClick={() => onToggle(task)}
              >
                {codeword(task.code)}
                {has(task) ? <Icon name="check" size={12} /> : null}
              </button>
            ))}
          </>
        )
      }
    </Popover>
  );
}
