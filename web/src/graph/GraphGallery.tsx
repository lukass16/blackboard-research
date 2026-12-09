import {
  GRAPH_TIMELINE_BINS,
  type GraphSummary,
  graphLabel,
  isPersonalGraph,
  type RosterMember,
  type TrackedTask,
} from "@lilac/core/protocol";
import { useState } from "react";
import type { Core } from "../core";
import { Icon } from "../shell/Icon";
import { GiveGraph, GraphActions, type GraphNotice } from "./GraphActions";
import { GraphAgents, GraphTasks, toggleGraph, useAssignedGraphs } from "./GraphAssign";

/** Rows added over time as a row of bars, the busiest span full height. */
export function GraphBars({ counts }: { counts: number[] }) {
  const top = Math.max(1, ...counts);
  if (counts.length === 0) return null;
  return (
    <svg
      className="graph-card-timeline"
      viewBox={`0 0 ${GRAPH_TIMELINE_BINS * 4} 16`}
      preserveAspectRatio="none"
      role="img"
      aria-label="Rows added over time"
    >
      {counts.map((count, index) => (
        <rect
          // A span is its place in the line, which never reorders.
          // biome-ignore lint/suspicious/noArrayIndexKey: bars are positional
          key={index}
          x={index * 4}
          width="3"
          y={16 - Math.max(count ? 2 : 1, (count / top) * 16)}
          height={Math.max(count ? 2 : 1, (count / top) * 16)}
          opacity={count ? 1 : 0.25}
        />
      ))}
    </svg>
  );
}

/** The one line on what a graph means. Click to edit, Enter to save, Escape to cancel. */
function AboutLine({ graph, core }: { graph: GraphSummary; core?: Core }) {
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState<string>();
  const save = () => {
    if (draft === undefined) return;
    if (draft.trim() === graph.about) return setDraft(undefined);
    core?.call("graphs/about", { name: graph.name, about: draft }).then(
      () => {
        setDraft(undefined);
        setError(undefined);
      },
      (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)),
    );
  };
  return (
    <>
      {draft === undefined ? (
        <button
          type="button"
          className="graph-card-about"
          data-empty={graph.about ? undefined : true}
          onClick={() => setDraft(graph.about)}
        >
          {graph.about || "Say what this graph means"}
        </button>
      ) : (
        <input
          // biome-ignore lint/a11y/noAutofocus: the line was just opened to type here
          autoFocus
          className="graph-card-about-input"
          aria-label={`What ${graphLabel(graph.name)} means`}
          value={draft}
          maxLength={160}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => {
            if (event.key === "Enter") save();
            if (event.key === "Escape") setDraft(undefined);
          }}
        />
      )}
      {error ? (
        <p className="graph-card-error" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}

/** Name and scope of a new graph. A personal graph is the user's own and shared by every project. */
function NewGraph({ core, onDone }: { core?: Core; onDone: () => void }) {
  const [name, setName] = useState("");
  const [personal, setPersonal] = useState(false);
  const [error, setError] = useState<string>();
  const create = () =>
    core
      ?.call("graphs/create", { name: name.trim(), personal })
      .then(onDone, (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
  return (
    <form
      className="graph-new"
      onSubmit={(event) => {
        event.preventDefault();
        void create();
      }}
    >
      <input
        // biome-ignore lint/a11y/noAutofocus: the form was just opened to type here
        autoFocus
        value={name}
        placeholder="graph-name"
        aria-label="Graph name"
        onChange={(event) => setName(event.target.value)}
      />
      <div className="segmented">
        {[false, true].map((scope) => (
          <button
            key={String(scope)}
            type="button"
            className={personal === scope ? "active" : undefined}
            aria-pressed={personal === scope}
            onClick={() => setPersonal(scope)}
          >
            {scope ? "Personal" : "Project"}
          </button>
        ))}
      </div>
      <button type="submit" className="timeline-button">
        Create
      </button>
      <button type="button" className="timeline-button" onClick={onDone}>
        Cancel
      </button>
      {error ? (
        <p className="graph-card-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

/**
 * The Knowledge window's first page: one small row per graph, like the sidebar's. Clicking a row opens the graph;
 * the row's own menu holds its settings, adding files and handing it to an agent.
 */
export function GraphGallery({
  graphs,
  core,
  roster,
  tasks,
  onOpen,
}: {
  graphs: GraphSummary[];
  core?: Core;
  roster: readonly RosterMember[];
  tasks: readonly TrackedTask[];
  onOpen: (name: string) => void;
}) {
  const { assigned, toggle } = useAssignedGraphs(core, roster);
  const [adding, setAdding] = useState(false);
  // The graph whose settings are unfolded, the one being handed out, and what the last upload did.
  const [settings, setSettings] = useState<string>();
  const [giving, setGiving] = useState<string>();
  const [notice, setNotice] = useState<GraphNotice>();
  const handToTask = (task: TrackedTask, graph: string) =>
    void core?.call("tasks/update", { code: task.code, graphs: toggleGraph(task.graphs ?? [], graph) });

  if (giving) return <GiveGraph core={core} name={giving} onBack={() => setGiving(undefined)} />;

  return (
    <div className="graph-gallery">
      <div className="graph-gallery-bar">
        <h2>Knowledge graphs</h2>
        {core && !adding ? (
          <button type="button" className="timeline-button" onClick={() => setAdding(true)}>
            New graph
          </button>
        ) : null}
      </div>
      {adding ? <NewGraph core={core} onDone={() => setAdding(false)} /> : null}
      {graphs.length === 0 && !adding ? (
        <p className="graph-gallery-none">No graph yet. Make one to keep what you read.</p>
      ) : null}
      {notice ? (
        <p className="graph-card-error" role="status" data-bad={notice.bad || undefined}>
          {notice.text}
        </p>
      ) : null}
      <ul className="graph-rows" aria-label="Knowledge graphs">
        {graphs.map((graph) => (
          <li key={graph.name}>
            <div className="graph-row">
              <button type="button" className="artefact-line" onClick={() => onOpen(graph.name)}>
                <span className="artefact-line-icon" aria-hidden="true">
                  <Icon name="knowledge" size={13} />
                </span>
                <span className="artefact-line-title">{graphLabel(graph.name)}</span>
                {isPersonalGraph(graph.name) ? <span className="graph-scope-tag">personal</span> : null}
                <span className="artefact-line-meta">
                  {graph.items} {graph.items === 1 ? "row" : "rows"}
                </span>
              </button>
              <GraphActions
                core={core}
                graph={graph}
                onGive={setGiving}
                onSettings={(name) => setSettings(settings === name ? undefined : name)}
                onNotice={setNotice}
              />
            </div>
            {settings === graph.name ? (
              <div className="graph-settings">
                <AboutLine graph={graph} core={core} />
                <div className="graph-card-hands">
                  <GraphAgents roster={roster} graph={graph.name} assigned={assigned} onToggle={toggle} />
                  <GraphTasks
                    tasks={tasks}
                    graph={graph.name}
                    onToggle={(task) => handToTask(task, graph.name)}
                  />
                </div>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
