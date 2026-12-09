import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Core } from "../core";

/**
 * A run's output in the middle pane. It scrolls on its own, and follows new output
 * while you stay at the bottom. Scroll up to read, and it stops following.
 */
export function RunLog({ core, id }: { core?: Core; id: string }) {
  const [log, setLog] = useState<{ text: string; truncated: boolean }>();
  const [full, setFull] = useState(false);
  const [error, setError] = useState<string>();
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  useEffect(() => {
    if (!core) return;
    let cancelled = false;
    const load = () =>
      core.call("runs/log", { id, full }).then(
        (next) => !cancelled && setLog(next),
        (reason: unknown) =>
          !cancelled && setError(reason instanceof Error ? reason.message : String(reason)),
      );
    load();
    // The core pushes the run list whenever a run prints or ends.
    const unsubscribe = core.on("runs/updated", load);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [core, id, full]);

  // Stick to the bottom after new output, unless the reader scrolled up.
  // biome-ignore lint/correctness/useExhaustiveDependencies: run whenever the text changes
  useLayoutEffect(() => {
    const box = scroller.current;
    if (box && following.current) box.scrollTop = box.scrollHeight;
  }, [log?.text]);

  if (error) return <p className="document-empty">{error}</p>;
  if (!log) return null;
  return (
    <div
      ref={scroller}
      className="run-log"
      onScroll={(event) => {
        const box = event.currentTarget;
        following.current = box.scrollHeight - box.scrollTop - box.clientHeight < 24;
      }}
    >
      {log.truncated ? (
        <button type="button" className="run-log-more" onClick={() => setFull(true)}>
          Show full log
        </button>
      ) : null}
      <pre>{log.text.trim() ? log.text : "No output yet."}</pre>
    </div>
  );
}
