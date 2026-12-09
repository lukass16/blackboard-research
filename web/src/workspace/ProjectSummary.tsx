import { useEffect, useRef, useState } from "react";
import { useApp } from "./app-context";

// Same ceiling as the core's summary store. A longer text is refused there too.
const SUMMARY_LIMIT = 1500;

/**
 * The project summary, above the tasks. A few lines a person edits in place; agents write the same text
 * through `update_summary`. The body is reading content, so it follows the reading font.
 */
export function ProjectSummary() {
  const { core } = useApp();
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  // What the core last confirmed, so a keystroke is not overwritten by an older push.
  const saved = useRef("");
  const draft = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (!core) return;
    let live = true;
    const show = (next: string) => {
      if (draft.current !== saved.current) return;
      saved.current = next;
      draft.current = next;
      setText(next);
    };
    core.call("summary/read").then(
      (result) => live && show(result.text),
      () => {},
    );
    const stop = core.on("summary/changed", ({ text: next }) => show(next));
    return () => {
      live = false;
      stop();
      clearTimeout(timer.current);
    };
  }, [core]);

  const save = (value: string) => {
    const next = value.trim();
    if (!core || next === saved.current) return;
    if (next.length > SUMMARY_LIMIT) {
      setError("Too long. Keep the summary to a few lines.");
      return;
    }
    setError("");
    core.call("summary/write", { text: next }).then(
      (result) => {
        saved.current = result.text;
      },
      (reason: unknown) => setError(reason instanceof Error ? reason.message : "Could not save."),
    );
  };

  return (
    <section className="project-summary">
      <h2>Summary</h2>
      <textarea
        className="project-summary-text"
        aria-label="Project summary"
        placeholder="What this project is about, and where it stands."
        rows={3}
        value={text}
        onChange={(event) => {
          const next = event.target.value;
          draft.current = next;
          setText(next);
          setError("");
          clearTimeout(timer.current);
          timer.current = setTimeout(() => save(next), 400);
        }}
        onBlur={() => {
          clearTimeout(timer.current);
          save(draft.current);
        }}
      />
      {error ? <p className="project-summary-error">{error}</p> : null}
    </section>
  );
}
