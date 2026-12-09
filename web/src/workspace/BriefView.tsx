import { BRIEF_PARTS, readBrief } from "@lilac/core/brief";
import { codeword, type TrackedTask } from "@lilac/core/protocol";
import { type ReactNode, useState } from "react";
import type { Core } from "../core";
import { AgentChip } from "./AgentChip";
import { useApp } from "./app-context";
import { ChatMarkdown } from "./chat-markdown";

const shortDate = (at: number) =>
  new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

/** The five parts of a brief as headed prose. A part in `marked` (an index) is one a waiting change touches. */
export function BriefParts({ text, marked = [] }: { text: string; marked?: number[] }) {
  const { runs, experimental, openReference } = useApp();
  const bodies = readBrief(text);
  return (
    <>
      {BRIEF_PARTS.map((part, index) => (
        <section key={part} className={marked.includes(index) ? "brief-part changed" : "brief-part"}>
          <h2>
            {part}
            {marked.includes(index) ? <span className="brief-changed">changed</span> : null}
          </h2>
          <ChatMarkdown
            text={bodies[index] ?? ""}
            runs={runs}
            experimental={experimental}
            labelOf={(_target, fallback) => fallback}
            onInspect={openReference}
          />
        </section>
      ))}
    </>
  );
}

/** The parts of `change` that differ from `brief`, by index. A first brief changes nothing yet. */
const changedParts = (brief: string | undefined, change: string) => {
  if (!brief) return [];
  const before = readBrief(brief);
  return readBrief(change)
    .map((body, index) => (body === before[index] ? -1 : index))
    .filter((index) => index >= 0);
};

/** The brief of a task: its five parts, the change an agent waits on, and a quiet log of what changed. */
export function BriefView({ code }: { code: string }) {
  const { core, tasks } = useApp();
  const task = tasks.find((other) => other.code === code);
  // The text in the editor. Set while a person edits, either the waiting change or the accepted brief.
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState<string>();
  if (!task) return <p className="document-empty">No task {codeword(code)}.</p>;
  const { brief, briefProposal: waiting } = task;

  // A refusal (a part left empty, too long) shows as one line under the editor.
  const run = async (call: (core: Core) => Promise<unknown>) => {
    if (!core) return;
    try {
      await call(core);
      setDraft(undefined);
      setError(undefined);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  if (draft !== undefined)
    return (
      <BriefShell task={task}>
        <textarea
          className="brief-editor"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          aria-label="Brief"
          spellCheck={false}
        />
        {error ? (
          <p className="task-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="task-actions">
          <button
            type="button"
            className="task-accept"
            onClick={() =>
              run((rpc) =>
                waiting
                  ? rpc.call("tasks/acceptBrief", { code, text: draft })
                  : rpc.call("tasks/writeBrief", { code, text: draft }),
              )
            }
          >
            Save
          </button>
          <button type="button" onClick={() => setDraft(undefined)}>
            Cancel
          </button>
        </div>
      </BriefShell>
    );

  if (!brief && !waiting)
    return (
      <BriefShell task={task}>
        <p className="document-empty">No brief for {codeword(code)} yet.</p>
        {core ? (
          <div className="task-actions">
            <button
              type="button"
              onClick={() => setDraft(BRIEF_PARTS.map((part) => `## ${part}\n`).join("\n"))}
            >
              Write one
            </button>
          </div>
        ) : null}
      </BriefShell>
    );

  const shown = waiting ?? brief;
  if (!shown) return null;
  return (
    <BriefShell task={task}>
      <div className="report-by">
        {shown.by ? <AgentChip agent={shown.by} /> : <span className="task-you">you</span>}
        <time dateTime={new Date(shown.at).toISOString()}>{shortDate(shown.at)}</time>
      </div>
      {waiting ? (
        <div className="brief-waiting">
          <span>{brief ? "Waiting for you:" : "Suggested as the brief:"}</span>
          <span>{waiting.why}</span>
          {core ? (
            <span className="task-actions">
              <button
                type="button"
                className="task-accept"
                onClick={() => run((rpc) => rpc.call("tasks/acceptBrief", { code }))}
              >
                Accept
              </button>
              <button type="button" onClick={() => setDraft(waiting.text)}>
                Edit
              </button>
              <button
                type="button"
                className="task-dismiss"
                onClick={() => run((rpc) => rpc.call("tasks/dismissBrief", { code }))}
              >
                Dismiss
              </button>
            </span>
          ) : null}
        </div>
      ) : null}
      <BriefParts text={shown.text} marked={waiting ? changedParts(brief?.text, waiting.text) : []} />
      {error ? (
        <p className="task-error" role="alert">
          {error}
        </p>
      ) : null}
      {core && !waiting ? (
        <div className="task-actions">
          <button type="button" onClick={() => setDraft(shown.text)}>
            Edit
          </button>
        </div>
      ) : null}
      {task.briefChanges?.length ? (
        <ul className="brief-log">
          {[...task.briefChanges].reverse().map((change) => (
            <li key={`${change.at}-${change.why}`}>
              <span className="task-date">{shortDate(change.at)}</span>
              {change.by ? <AgentChip agent={change.by} /> : <span className="task-you">you</span>}
              <span>{change.why}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </BriefShell>
  );
}

/** The page every state of the brief sits in: the codeword and the Task's sentence on top. */
function BriefShell({ task, children }: { task: TrackedTask; children: ReactNode }) {
  return (
    <article className="note question-view brief-view">
      <div className="q-page">
        <p className="q-meta">Brief · {codeword(task.code)}</p>
        <h1>{task.text}</h1>
        {children}
      </div>
    </article>
  );
}
