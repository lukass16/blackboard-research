import { useCallback, useEffect, useState } from "react";
import type { Core } from "../core";
import type { ToolReport } from "./bridge";

/** Short status. A missing tool is optional. */
export function toolStatus(tool: ToolReport): string {
  if (!tool.installed) return "Not installed";
  if (!tool.login) return "Installed";
  return tool.loggedIn ? "Logged in" : "Not logged in";
}

/** Ready for use on the home footer: installed, and plan login when the CLI supports it. */
export function toolReady(tool: ToolReport): boolean {
  if (!tool.installed) return false;
  if (!tool.login) return true;
  return tool.loggedIn === true;
}

/** Claude Code, Codex, and OpenCode, probed by the desktop shell. Probes again when an install or login ends. */
export function useTools(core?: Core): ToolReport[] | undefined {
  const [tools, setTools] = useState<ToolReport[]>();
  const probe = window.lilac?.tools;
  const reload = useCallback(() => void probe?.().then(setTools), [probe]);

  useEffect(reload, [reload]);
  useEffect(() => {
    if (!core) return;
    const offLogin = core.on("logins/exited", reload);
    const offInstall = core.on("tools/installed", reload);
    return () => {
      offLogin();
      offInstall();
    };
  }, [core, reload]);

  return tools;
}

/** One-line agent marks for the home footer (SSR-testable without probing). */
export function AgentStatusMarks({ tools }: { tools: ToolReport[] | undefined }) {
  if (!tools) return <span className="home-agent-wait">Checking agents…</span>;
  const shown = tools.filter((tool) => tool.id === "opencode");
  return (
    <>
      {shown.map((tool, index) => (
        <span
          key={tool.id}
          className="home-agent"
          title={`${tool.id === "opencode" ? "Blackboard" : tool.label}: ${toolStatus(tool)}`}
        >
          {index > 0 ? (
            <span className="home-agent-sep" aria-hidden="true">
              ·
            </span>
          ) : null}
          <span className={toolReady(tool) ? "home-agent-mark ready" : "home-agent-mark"} aria-hidden="true">
            {toolReady(tool) ? "✓" : "·"}
          </span>
          {tool.id === "opencode" ? "Blackboard" : tool.label}
        </span>
      ))}
    </>
  );
}
