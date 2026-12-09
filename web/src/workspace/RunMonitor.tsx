import type { Run } from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import type { Core } from "../core";
import { Empty } from "../shell/Empty";

/** Name of a run, for its window's tab. */
export function runLabel(runs: Run[], id: string) {
  return runs.find((run) => run.id === id)?.name ?? id;
}

/**
 * One line per background run: name, state with elapsed time, last log line, and Stop.
 * Runs live in the core, so this list is the same after the window closes and reopens.
 */
export function RunMonitor({
  core,
  runs,
  onOpen,
}: {
  core?: Core;
  runs: Run[];
  onOpen: (id: string) => void;
}) {
  const [command, setCommand] = useState("");
  const [error, setError] = useState<string>();
  const now = useNow(runs.some((run) => run.state === "running"));

  async function start() {
    if (!core || !command.trim()) return;
    try {
      const run = await core.call("runs/start", { command });
      setCommand("");
      setError(undefined);
      onOpen(run.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }

  return (
    <section>
      <h2>Runs</h2>
      <input
        className="run-input"
        value={command}
        placeholder="Start a run, e.g. python train.py"
        spellCheck={false}
        onChange={(event) => setCommand(event.target.value)}
        onKeyDown={(event) => event.key === "Enter" && void start()}
      />
      {error ? <p className="slot">{error}</p> : null}
      {runs.length === 0 ? (
        <Empty
          icon="runs"
          title="No runs yet"
          hint="Start a command above and it keeps running when you close the window."
        />
      ) : (
        <ul className="run-list">
          {runs.map((run) => (
            <li key={run.id}>
              <button type="button" className="row run-row" onClick={() => onOpen(run.id)}>
                <span className="run-name">{run.name}</span>
                <span className="run-state">{stateText(run, now)}</span>
                <span className="run-line">{run.lastLine}</span>
              </button>
              {run.state === "running" ? (
                <button
                  type="button"
                  className="run-stop"
                  onClick={() => core?.call("runs/stop", { id: run.id })}
                >
                  Stop
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Re-render every second while something is running, so elapsed time counts up. */
function useNow(ticking: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);
  return now;
}

export function stateText(run: Run, now: number) {
  const elapsed = formatElapsed((run.endedAt ?? now) - run.startedAt);
  const state = run.state === "failed" ? `failed (${run.exitCode})` : run.state;
  return `${state} · ${elapsed}`;
}

function formatElapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}
