import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { Core } from "../core";
import type { ToolReport } from "./bridge";
import { AgentStatusMarks, toolStatus, useTools } from "./Tools";

// Loaded on first Install or Log in. Keeps xterm (and its CSS import) out of the home screen tests.
const TerminalView = lazy(() =>
  import("../workspace/Terminal").then((module) => ({ default: module.TerminalView })),
);

/**
 * One row per tool. A missing one gets Install, an installed one that needs it gets Log in. Both run
 * in a terminal that opens under the rows, so the person can watch and answer prompts.
 * Renders nothing in a plain browser, which has no desktop bridge.
 */
export function SetupPanel({ core, tools }: { core?: Core; tools: ToolReport[] | undefined }) {
  // The shell running the last action. The terminal appears once there is one.
  const [shell, setShell] = useState<string>();
  const [error, setError] = useState<string>();

  if (!window.lilac?.tools) return null;
  if (!tools) return <p className="tool-wait">Checking Blackboard…</p>;

  const start = (action: Promise<{ id: string }> | undefined) =>
    action?.then(
      ({ id }) => setShell(id),
      (reason) => setError(String(reason)),
    );

  return (
    <>
      <ul className="tool-list">
        {tools
          .filter((tool) => tool.id === "opencode")
          .map((tool) => (
            <li key={tool.id} className="tool-row">
              <span className="tool-name">{tool.id === "opencode" ? "Blackboard" : tool.label}</span>
              <span className="tool-status">{toolStatus(tool)}</span>
              <span className="spacer" />
              {tool.installed ? null : (
                <button
                  type="button"
                  disabled={!core}
                  onClick={() => void start(core?.call("tools/install", { tool: tool.id }))}
                >
                  Install
                </button>
              )}
              {tool.installed && tool.login && !tool.loggedIn ? (
                <button
                  type="button"
                  disabled={!core}
                  onClick={() =>
                    void start(core?.call("logins/start", { harness: tool.login as "claude" | "codex" }))
                  }
                >
                  Log in
                </button>
              ) : null}
            </li>
          ))}
      </ul>
      {error ? <p className="tool-wait">{error}</p> : null}
      {shell ? (
        <div className="setup-terminal">
          <Suspense fallback={null}>
            <TerminalView core={core} shell={shell} />
          </Suspense>
        </div>
      ) : null}
    </>
  );
}

/** Tiny home footer: agent name + dot or check, and a Setup popover with install / log in. */
export function AgentsFooter({
  core,
  onSettings,
  onEnvironments,
  onRosters,
}: {
  core?: Core;
  onSettings?: () => void;
  onEnvironments?: () => void;
  onRosters?: () => void;
}) {
  const tools = useTools(core);
  const [setupOpen, setSetupOpen] = useState(false);
  const rootRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!setupOpen) return;
    const close = (event: KeyboardEvent) => event.key === "Escape" && setSetupOpen(false);
    const dismiss = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setSetupOpen(false);
    };
    window.addEventListener("keydown", close);
    window.addEventListener("mousedown", dismiss);
    return () => {
      window.removeEventListener("keydown", close);
      window.removeEventListener("mousedown", dismiss);
    };
  }, [setupOpen]);

  if (!window.lilac?.tools && !onSettings) return null;

  return (
    <footer ref={rootRef} className="home-agents-footer">
      <p className="home-agents-line">
        {onSettings ? (
          <>
            <button type="button" className="home-agents-setup" onClick={onSettings}>
              Settings
            </button>
            <span className="home-agent-sep" aria-hidden="true">
              ·
            </span>
          </>
        ) : null}
        {onEnvironments ? (
          <>
            <button type="button" className="home-agents-setup" onClick={onEnvironments}>
              Environments
            </button>
            <span className="home-agent-sep" aria-hidden="true">
              ·
            </span>
          </>
        ) : null}
        {onRosters ? (
          <>
            <button type="button" className="home-agents-setup" onClick={onRosters}>
              Rosters
            </button>
            <span className="home-agent-sep" aria-hidden="true">
              ·
            </span>
          </>
        ) : null}
        <AgentStatusMarks tools={tools} />
        <span className="home-agent-sep" aria-hidden="true">
          ·
        </span>
        <button
          type="button"
          className="home-agents-setup"
          aria-expanded={setupOpen}
          onClick={() => setSetupOpen((open) => !open)}
        >
          Setup
        </button>
      </p>
      {setupOpen ? (
        <div className="home-agents-popover" role="dialog" aria-label="Optional agent setup">
          <p className="home-agents-popover-hint">
            Agents are optional. Install or log in runs in the terminal below, where you can answer prompts.
          </p>
          <SetupPanel core={core} tools={tools} />
        </div>
      ) : null}
    </footer>
  );
}
