import type { Run } from "@lilac/core/protocol";
import type { Core } from "../core";
import { authorsShort, useSources } from "../editor/sources";
import { Empty } from "../shell/Empty";
import { RunMonitor } from "./RunMonitor";

/** The Runs window: start a command, open a run's log, stop it. */
export function RunsView({
  core,
  runs,
  onOpenRun,
}: {
  core?: Core;
  runs: Run[];
  onOpenRun: (id: string) => void;
}) {
  return (
    <div className="list-view">
      <RunMonitor core={core} runs={runs} onOpen={onOpenRun} />
    </div>
  );
}

/** The Sources window: the papers cached in the project. */
export function SourcesView() {
  const sources = useSources();
  if (sources.length === 0)
    return <Empty icon="sources" title="No sources yet" hint="Papers the agent caches appear here." />;
  return (
    <div className="list-view">
      <h2>Sources</h2>
      <ul className="source-list">
        {sources.map((source) => (
          <li key={source.id} className="source-row">
            <span className="source-title">{source.title}</span>
            <span className="source-meta">
              {authorsShort(source.authors)}
              {source.year ? ` · ${source.year}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
