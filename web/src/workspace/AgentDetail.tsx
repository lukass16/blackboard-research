import { type AgentNode, codeword, taskStatus } from "@lilac/core/protocol";
import { runDuration } from "./agent-tree";
import { useApp } from "./app-context";
import { TaskMark } from "./TaskTable";
import { tasksOfAgent } from "./tasks";

/** The side of the Agents window: what one node was asked, what it has done, and how it ended. */
export function AgentDetail({ node, onClose }: { node: AgentNode; onClose: () => void }) {
  const duration = runDuration(node);
  const { tasks, activities } = useApp();
  const linked = tasksOfAgent(tasks, node.agent);
  const working = activities.map((activity) => activity.agent);
  return (
    <aside className="agent-detail">
      <header>
        <p className={`agent-status ${node.status}`}>{node.status}</p>
        <button type="button" className="agent-detail-close" onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>
      <h2>{node.type}</h2>
      {duration ? <p className="agent-detail-meta">{duration}</p> : null}
      {linked.length > 0 ? (
        <>
          <p className="agent-detail-meta">Tasks</p>
          <ul className="agent-tasks">
            {linked.map((task) => (
              <li key={task.code}>
                <TaskMark kind={task.kind} />
                <span className="agent-task-text">
                  <span className="task-code">{codeword(task.code)}</span> {task.text}
                </span>
                <span className={`task-status ${taskStatus(task, working)}`}>
                  {taskStatus(task, working)}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {node.prompt ? (
        <>
          <p className="agent-detail-meta">Prompt</p>
          <p className="agent-detail-prompt">{node.prompt}</p>
        </>
      ) : null}
      {node.activity ? <p className="agent-detail-line">{node.activity}</p> : null}
      {node.tools.length > 0 ? (
        <ul className="agent-tools">
          {node.tools.map((tool) => (
            <li key={tool.id}>
              <span>{tool.title}</span>
              <span className="agent-detail-meta">{tool.status}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {node.result ? (
        <>
          <p className="agent-detail-meta">Result</p>
          <p className="agent-detail-prompt">{node.result}</p>
        </>
      ) : null}
    </aside>
  );
}
