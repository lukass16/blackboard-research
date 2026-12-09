import { useEffect, useRef, useState } from "react";
import type { Core } from "../core";

type Save = { markdown: string; base: string };

/**
 * One note's load and autosave. The core's `notes/write` takes the markdown the edit started from
 * (`base`), so a save never overwrites a change that landed on disk in the meantime.
 */
export function useNote(core: Core | undefined, path: string) {
  const [loaded, setLoaded] = useState<{ markdown: string } | { error: string }>();
  const [unsaved, setUnsaved] = useState(false);
  const [saveError, setSaveError] = useState<string>();

  const coreRef = useRef(core);
  coreRef.current = core;
  // Last markdown known to be on disk. A write sends it as `base`.
  const baseRef = useRef<string>(undefined);
  const pendingRef = useRef<Save>(undefined);
  const writingRef = useRef(false);
  // Bumped when an external change wins, so an in-flight save does not overwrite it on screen.
  const epochRef = useRef(0);
  const timerRef = useRef<number>(undefined);
  const flushRef = useRef<() => Promise<void>>(async () => {});

  // A function, not inline, so TypeScript re-reads the ref after each await instead of assuming it stayed empty.
  function takePending() {
    const job = pendingRef.current;
    pendingRef.current = undefined;
    return job;
  }

  // Write what is pending, then whatever arrived during the write, until nothing is left.
  async function flush() {
    if (!coreRef.current || writingRef.current) return;
    writingRef.current = true;
    try {
      for (;;) {
        const job = takePending();
        if (!job || !coreRef.current) break;
        if (job.markdown === job.base) continue;
        const epoch = epochRef.current;
        let written: { markdown: string };
        try {
          written = await coreRef.current.call("notes/write", { path, ...job });
        } catch (error) {
          if (!pendingRef.current) pendingRef.current = job;
          setSaveError(error instanceof Error ? error.message : String(error));
          setUnsaved(true);
          break;
        }
        if (epoch !== epochRef.current) continue;
        baseRef.current = written.markdown;
        // Keystrokes during the write keep the new disk copy as their base.
        const queued = pendingRef.current;
        if (queued) pendingRef.current = { ...queued, base: written.markdown };
        setLoaded({ markdown: written.markdown });
        setUnsaved(pendingRef.current !== undefined);
        setSaveError(undefined);
      }
    } finally {
      writingRef.current = false;
    }
  }
  flushRef.current = flush;

  // Debounced autosave.
  function edit(markdown: string) {
    const disk = baseRef.current ?? "";
    if (markdown === disk) {
      pendingRef.current = undefined;
      clearTimeout(timerRef.current);
      setUnsaved(false);
      return;
    }
    pendingRef.current = { markdown, base: pendingRef.current?.base ?? disk };
    setUnsaved(true);
    setSaveError(undefined);
    clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => void flushRef.current(), 400);
  }

  useEffect(() => {
    if (!core) return;
    let cancelled = false;
    void flushRef.current();
    core.call("notes/read", { path }).then(
      (markdown) => {
        if (cancelled) return;
        baseRef.current = markdown;
        setLoaded({ markdown });
        setUnsaved(pendingRef.current !== undefined);
      },
      (error: unknown) => {
        if (cancelled) return;
        baseRef.current = undefined;
        setLoaded({ error: error instanceof Error ? error.message : String(error) });
        setUnsaved(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [core, path]);

  // A change from outside (an agent write) replaces the text and drops any unsaved keystrokes.
  useEffect(() => {
    if (!core) return;
    return core.on("notes/changed", ({ path: changed, markdown }) => {
      if (changed !== path) return;
      epochRef.current += 1;
      pendingRef.current = undefined;
      clearTimeout(timerRef.current);
      baseRef.current = markdown;
      setLoaded({ markdown });
      setUnsaved(false);
    });
  }, [core, path]);

  // Cmd/Ctrl+S saves now, and closing the window or switching tabs never loses the last keystrokes.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key !== "s") return;
      event.preventDefault();
      clearTimeout(timerRef.current);
      void flushRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      clearTimeout(timerRef.current);
      void flushRef.current();
    };
  }, []);

  const status = saveError
    ? "save failed"
    : unsaved
      ? "unsaved"
      : loaded && "markdown" in loaded
        ? "saved"
        : "";
  return { loaded, status, edit };
}
