import type { PermissionMode } from "@lilac/core/protocol";
import { useCallback, useEffect, useState } from "react";
import type { Core } from "../core";

const MODES: { value: PermissionMode; label: string }[] = [
  { value: "ask", label: "Ask" },
  { value: "plan", label: "Plan" },
  { value: "agent", label: "Agent" },
];

function nextMode(mode: PermissionMode): PermissionMode {
  const index = MODES.findIndex((item) => item.value === mode);
  return MODES[(index + 1) % MODES.length]?.value ?? "agent";
}

/**
 * Ask / Plan / Agent for one member, in the composer status row.
 * Shift+Tab cycles it, the same chord Claude Code uses.
 * The color is a muted palette accent: blue, amber, sage.
 */
export function PermissionModeSelect({
  core,
  agent,
  onMode,
}: {
  core?: Core;
  /** Roster member this control shows. Absent reads the project default. */
  agent?: string;
  onMode?: (mode: PermissionMode) => void;
}) {
  const [mode, setMode] = useState<PermissionMode>();

  useEffect(() => {
    if (!core) return;
    let live = true;
    // Drop the previous member's mode until this member's read returns.
    setMode(undefined);
    void core.call("permissions/read", agent ? { agent } : undefined).then((result) => {
      if (!live) return;
      setMode(result.mode);
      onMode?.(result.mode);
    });
    const stop = core.on("permissions/updated", (event) => {
      // A project-wide change applies here. Another member's change does not.
      if (event.agent && event.agent !== agent) return;
      setMode(event.mode);
      onMode?.(event.mode);
    });
    return () => {
      live = false;
      stop();
    };
  }, [core, agent, onMode]);

  const choose = useCallback(
    (next: PermissionMode) => {
      if (!core || next === mode) return;
      const previous = mode;
      setMode(next);
      onMode?.(next);
      void core.call("permissions/set", { mode: next, ...(agent ? { agent } : {}) }).catch(() => {
        if (previous) {
          setMode(previous);
          onMode?.(previous);
        }
      });
    },
    [core, mode, agent, onMode],
  );

  // Cycle while the composer is focused. Shift+Tab is Claude Code's mode chord.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return;
      const target = event.target;
      const root = target instanceof Element ? target.closest(".composer") : undefined;
      if (!root || !mode) return;
      event.preventDefault();
      choose(nextMode(mode));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [choose, mode]);

  return (
    <label className="mode-select" data-mode={mode} title="Shift+Tab cycles mode">
      <span className="mode-dot" aria-hidden="true" />
      <select
        className="status-select"
        aria-label="Permission mode"
        value={mode ?? "agent"}
        disabled={!core || mode === undefined}
        onChange={(event) => {
          const next = MODES.find((item) => item.value === event.target.value)?.value;
          if (next) choose(next);
        }}
      >
        {MODES.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </select>
    </label>
  );
}
