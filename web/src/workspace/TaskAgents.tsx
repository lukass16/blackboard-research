import type { TrackedTask } from "@lilac/core/protocol";
import { useState } from "react";
import type { Core } from "../core";
import { Icon } from "../shell/Icon";
import { themeColor } from "../theme-color";
import { AgentChip } from "./AgentChip";
import { useApp } from "./app-context";
import { agentStyle } from "./transcript-chrome";

/**
 * The agents on an open task, edited in its open row: an `x` takes one off, and a small menu of the
 * roster members not on it yet puts another on. The agent learns on its next turn.
 */
export function TaskAgents({
  task,
  act,
}: {
  task: TrackedTask;
  act: (call: (core: Core) => Promise<unknown>) => void;
}) {
  const { roster } = useApp();
  const [adding, setAdding] = useState(false);
  const free = roster.filter((member) => !task.agents.includes(member.name));
  return (
    <div className="task-agent-editor">
      {task.agents.map((agent) => (
        <span key={agent} className="task-agent-removable">
          <AgentChip agent={agent} />
          <button
            type="button"
            className="task-agent-remove"
            aria-label={`Take ${agent} off`}
            onClick={() => act((core) => core.call("tasks/unassign", { code: task.code, agent }))}
          >
            <Icon name="close" size={10} />
          </button>
        </span>
      ))}
      {free.length > 0 ? (
        <button
          type="button"
          className="task-add-agent"
          aria-expanded={adding}
          onClick={() => setAdding(!adding)}
        >
          Add agent
        </button>
      ) : null}
      {adding ? (
        <div className="task-agent-menu" role="menu">
          {free.map((member) => (
            <button
              key={member.name}
              type="button"
              role="menuitem"
              className="agent-chip task-agent-option"
              style={agentStyle(themeColor(member.color))}
              onClick={() => {
                setAdding(false);
                act((core) => core.call("tasks/assign", { code: task.code, agent: member.name }));
              }}
            >
              <span className="agent-chip-dot" aria-hidden="true" />
              {member.name}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
