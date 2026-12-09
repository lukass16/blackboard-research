import { useEffect, useState } from "react";
import type { Core } from "../core";
import { NoteEditor } from "../editor/NoteEditor";

/** The packed project map, read-only. The same Markdown is sent to the agent. */
export function MapView({ core }: { core?: Core }) {
  const [markdown, setMarkdown] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!core) return;
    let cancelled = false;
    core.call("map/read").then(
      (result) => {
        if (!cancelled) setMarkdown(result.markdown);
      },
      (reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason));
      },
    );
    const unsubscribe = core.on("map/updated", (update) => {
      if (!cancelled) setMarkdown(update.markdown);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [core]);

  if (error) return <p className="document-empty">{error}</p>;
  if (markdown === undefined) return null;
  return <NoteEditor markdown={markdown} editable={false} onChange={() => {}} />;
}
