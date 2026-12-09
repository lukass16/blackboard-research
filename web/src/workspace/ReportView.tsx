import { codeword } from "@lilac/core/protocol";
import { AgentChip } from "./AgentChip";
import { useApp } from "./app-context";
import { ChatMarkdown } from "./chat-markdown";
import { ReviewStrip } from "./ReviewStrip";
import { workLogOf } from "./tasks";

/**
 * The research report of a question: what an agent wrote for a person to read. It lives on the task, so it
 * is the same on every branch and stays once the question is complete. The text is the channel's Markdown,
 * so a file path, a run name, `finding:<id>`, and `source:<id>` open from here.
 */
export function ReportView({ code }: { code: string }) {
  const { tasks, runs, experimental, graph, openReference, openQuestion } = useApp();
  const task = tasks.find((other) => other.code === code);
  const report = task?.researchReport;
  if (!task || !report) return <p className="document-empty">No report for {codeword(code)} yet.</p>;
  // The work log holds the tests and findings the report rests on.
  const workLog = workLogOf(task, graph, experimental);
  return (
    <article className="note question-view report-view">
      <div className="q-page">
        <p className="q-meta">Research report · {codeword(task.code)}</p>
        <h1>{task.text}</h1>
        <div className="report-by">
          {report.agent ? <AgentChip agent={report.agent} /> : null}
          <time dateTime={new Date(report.at).toISOString()}>
            {new Date(report.at).toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
              year: "numeric",
            })}
          </time>
          {workLog ? (
            <button type="button" onClick={() => openQuestion(workLog)}>
              Work log
            </button>
          ) : null}
        </div>
        <ReviewStrip task={task} />
        <ChatMarkdown
          text={report.text}
          runs={runs}
          experimental={experimental}
          labelOf={(_target, fallback) => fallback}
          onInspect={openReference}
        />
      </div>
    </article>
  );
}
