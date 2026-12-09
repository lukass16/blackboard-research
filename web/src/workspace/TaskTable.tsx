import { codeword, type TrackedTask, type TrackedTaskKind } from "@lilac/core/protocol";
import { type FormEvent, type ReactNode, useState } from "react";
import type { Core } from "../core";
import { Icon } from "../shell/Icon";
import { AgentChip } from "./AgentChip";
import { useApp } from "./app-context";
import { BriefParts } from "./BriefView";
import { TaskAgents } from "./TaskAgents";
import { TaskLimitForm } from "./TaskLimitForm";
import {
  addPlace,
  type DoneProposal,
  type NewProposal,
  openBelow,
  proposalPlaces,
  type TaskRow,
  taskRows,
  workLogOf,
} from "./tasks";

const INDENT = 18;
const shortDate = (at: number) =>
  new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/**
 * The kind of a task, in its color: a filled square for a goal, a `?` for a question. Both are drawn on
 * one 16 unit grid, the `?` with a heavy round stroke, so the two carry the same weight in a row.
 */
export function TaskMark({ kind }: { kind: TrackedTaskKind }) {
  const label = kind === "goal" ? "Goal" : "Question";
  return (
    <span className={`task-mark ${kind}`} role="img" aria-label={label} title={label}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        {kind === "goal" ? (
          <rect x="2.5" y="2.5" width="11" height="11" rx="3" fill="currentColor" />
        ) : (
          <>
            <path
              d="M4.6 5.5a3.4 3.4 0 1 1 5.6 2.6C9 9 8 9.5 8 10.9"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="8" cy="13.9" r="1.3" fill="currentColor" />
          </>
        )}
      </svg>
    </span>
  );
}

type Draft = { kind: TrackedTaskKind; code: string; text: string; metric: string };

/** Add and edit share one form, shown where the task lands. Enter submits. Edit keeps the kind fixed. */
function TaskForm({
  initial,
  editing,
  error,
  onSubmit,
  onCancel,
}: {
  initial: Draft;
  editing: boolean;
  error?: string;
  onSubmit: (draft: Draft) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit(draft);
  };
  return (
    <form className="task-form" onSubmit={submit}>
      {editing ? null : (
        <div className="segmented">
          {(["goal", "question"] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              className={draft.kind === kind ? "active" : undefined}
              aria-pressed={draft.kind === kind}
              onClick={() => setDraft({ ...draft, kind })}
            >
              {kind === "goal" ? "Goal" : "Question"}
            </button>
          ))}
        </div>
      )}
      {/* Codeword, then sentence: the order a row shows them in. */}
      <div className="task-form-line">
        <input
          className="task-code-input"
          value={draft.code}
          placeholder="Codeword"
          aria-label="Codeword"
          title="One word, or two joined by a hyphen, like Damping or Gamma-Fit. Left empty, it is made from the sentence."
          onChange={(event) => setDraft({ ...draft, code: event.target.value })}
        />
        <input
          // biome-ignore lint/a11y/noAutofocus: the form was just opened to type here
          autoFocus
          value={draft.text}
          placeholder="One plain sentence"
          aria-label="Task"
          onChange={(event) => setDraft({ ...draft, text: event.target.value })}
        />
      </div>
      <input
        value={draft.metric}
        placeholder="What to optimize (optional)"
        aria-label="What to optimize"
        onChange={(event) => setDraft({ ...draft, metric: event.target.value })}
      />
      <div className="task-actions">
        <button type="submit">{editing ? "Save" : "Add"}</button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {error ? (
        <p className="task-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

/** Complete one task. Tasks still open below it are listed first, and a second step asks about them. */
function CompleteStep({
  initial = "",
  below,
  error,
  onComplete,
  onCancel,
}: {
  initial?: string;
  below: TrackedTask[];
  error?: string;
  onComplete: (outcome: string, cascade: boolean) => void;
  onCancel: () => void;
}) {
  const [outcome, setOutcome] = useState(initial);
  const [asking, setAsking] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (below.length > 0 && !asking) setAsking(true);
    else onComplete(outcome, below.length > 0);
  };
  return (
    <form className="task-form" onSubmit={submit}>
      {asking ? (
        <>
          <p className="task-ask">These are still open. Complete them too?</p>
          <ul className="task-open-below">
            {below.map((task) => (
              <li key={task.code}>
                <span className="task-code">{codeword(task.code)}</span> {task.text}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <input
          // biome-ignore lint/a11y/noAutofocus: the step was just opened to type here
          autoFocus
          value={outcome}
          placeholder="Outcome, in one sentence (optional)"
          aria-label="Outcome"
          onChange={(event) => setOutcome(event.target.value)}
        />
      )}
      <div className="task-actions">
        <button type="submit">{asking ? "Complete all" : "Complete"}</button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {error ? (
        <p className="task-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

/**
 * What an open row offers: its reports, the outcome, its agents, an agent's suggestion that it is done, and
 * the actions. Closing the row drops a half-done step.
 */
export function TaskDetail({
  task,
  done,
  archive,
  below,
  hasBelow,
  error,
  act,
  onAdd,
  onEdit,
  onCancel,
}: {
  task: TrackedTask;
  done?: DoneProposal;
  archive: boolean;
  below: TrackedTask[];
  hasBelow: boolean;
  error?: string;
  act: (call: (core: Core) => Promise<unknown>) => void;
  onAdd: () => void;
  onEdit: () => void;
  onCancel: () => void;
}) {
  const { core, experimental, graph, openQuestion, openWindow } = useApp();
  const workLog = workLogOf(task, graph, experimental);
  // The step in progress. `accept` is the same step as `complete`, filled in with what the agent suggested.
  // Delete asks first, because a deleted task does not go to the archive.
  const [step, setStep] = useState<"complete" | "accept" | "delete" | "limit">();
  const completing = step === "complete" || step === "accept";
  const cancel = () => {
    setStep(undefined);
    onCancel();
  };
  return (
    <div className="task-detail">
      {task.reports.length > 0 ? (
        <ul className="task-reports">
          {task.reports.map((report) => (
            <li key={`${report.at}-${report.text}`}>
              <span className="task-date">{shortDate(report.at)}</span>
              {report.agent ? <AgentChip agent={report.agent} /> : <span className="task-you">you</span>}
              <span>{report.text}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {task.outcome ? <p className="task-sub">Outcome: {task.outcome}</p> : null}
      {core && !archive ? <TaskAgents task={task} act={act} /> : null}
      {done ? (
        <div className="task-proposed-done">
          <AgentChip agent={done.by} />
          <span className="task-date">suggests it is done:</span>
          <span>{done.outcome}</span>
          {core && !step ? (
            <span className="task-actions">
              <button
                type="button"
                className="task-accept"
                onClick={() =>
                  below.length > 0
                    ? setStep("accept")
                    : act((rpc) => rpc.call("tasks/accept", { id: done.id }))
                }
              >
                Accept
              </button>
              <button
                type="button"
                className="task-dismiss"
                onClick={() => act((rpc) => rpc.call("tasks/dismiss", { id: done.id }))}
              >
                Dismiss
              </button>
            </span>
          ) : null}
        </div>
      ) : null}
      {completing ? (
        <CompleteStep
          initial={step === "accept" ? done?.outcome : undefined}
          below={below}
          error={error}
          onComplete={(outcome, cascade) =>
            act((rpc) =>
              step === "accept" && done
                ? rpc.call("tasks/accept", { id: done.id, outcome, cascade })
                : rpc.call("tasks/complete", { code: task.code, outcome, cascade }),
            )
          }
          onCancel={cancel}
        />
      ) : step === "delete" ? (
        <div className="task-form">
          <p className="task-ask">Delete this for good? It does not go to the archive.</p>
          <div className="task-actions">
            <button type="button" onClick={() => act((rpc) => rpc.call("tasks/remove", { code: task.code }))}>
              Delete
            </button>
            <button type="button" onClick={cancel}>
              Cancel
            </button>
          </div>
        </div>
      ) : step === "limit" ? (
        <TaskLimitForm
          task={task}
          onSave={(limit) =>
            act(async (rpc) => {
              await rpc.call("tasks/update", { code: task.code, limit });
              setStep(undefined);
            })
          }
          onCancel={cancel}
        />
      ) : core ? (
        <div className="task-actions">
          {archive ? (
            <button type="button" onClick={() => act((rpc) => rpc.call("tasks/reopen", { code: task.code }))}>
              Reopen
            </button>
          ) : (
            <>
              <button type="button" onClick={onAdd}>
                Add below
              </button>
              <button type="button" onClick={onEdit}>
                Edit
              </button>
              <button type="button" onClick={() => setStep("complete")}>
                Complete
              </button>
              {hasBelow ? null : (
                <button type="button" onClick={() => setStep("delete")}>
                  Delete
                </button>
              )}
            </>
          )}
          <button type="button" onClick={() => openWindow({ kind: "brief", code: task.code })}>
            Brief
          </button>
          <button type="button" onClick={() => openWindow({ kind: "cost", code: task.code })}>
            See cost
          </button>
          {archive ? null : (
            <button type="button" onClick={() => setStep("limit")}>
              Limit
            </button>
          )}
          {task.researchReport ? (
            <button type="button" onClick={() => openWindow({ kind: "report", code: task.code })}>
              Report
            </button>
          ) : null}
          {workLog ? (
            <button type="button" onClick={() => openQuestion(workLog)}>
              Work log
            </button>
          ) : null}
        </div>
      ) : null}
      {error && !completing ? (
        <p className="task-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The status cell: green with a live dot while an agent works, plain when idle, cyan with a check once complete.
 * `Done?` marks an agent's waiting suggestion. `Brief` opens a task's brief (`Brief?` while a change waits for a person). `Report` opens the research report of a question that has one.
 */
function TaskStatusCell({ row, done }: { row: TaskRow; done?: DoneProposal }) {
  const { openWindow } = useApp();
  const { status, task } = row;
  return (
    <td className={`task-status ${status}`}>
      {status === "active" ? <span className="task-live" aria-hidden="true" /> : null}
      {status === "complete" ? <Icon name="check" size={12} /> : null}
      {status}
      {task.completedAt ? <span className="task-date">{shortDate(task.completedAt)}</span> : null}
      {done ? <span className="task-done-pill">Done?</span> : null}
      {task.brief || task.briefProposal ? (
        <button
          type="button"
          className={task.briefProposal ? "task-done-pill" : "task-brief-pill"}
          onClick={() => openWindow({ kind: "brief", code: task.code })}
        >
          {task.briefProposal ? "Brief?" : "Brief"}
        </button>
      ) : null}
      {task.researchReport ? (
        <button
          type="button"
          className="task-report-pill"
          onClick={() => openWindow({ kind: "report", code: task.code })}
        >
          Report
        </button>
      ) : null}
    </td>
  );
}

/** An agent's suggested task, shown where it would land. Accept makes it a task. Dismiss drops it for good. */
function ProposalRow({
  proposal,
  depth,
  error,
  act,
}: {
  proposal: NewProposal;
  depth: number;
  error?: string;
  act: (call: (core: Core) => Promise<unknown>) => void;
}) {
  const { core } = useApp();
  return (
    <tr className="task-row task-proposal">
      <td className="task-item">
        <div style={{ paddingLeft: depth * INDENT }}>
          <div className="task-proposal-text">
            <TaskMark kind={proposal.kind} />
            <span className="task-code">{codeword(proposal.code)}</span>
            <span>{proposal.text}</span>
          </div>
          {proposal.metric ? <p className="task-sub">Optimize: {proposal.metric}</p> : null}
          {proposal.brief ? (
            <details className="task-brief">
              <summary>Brief</summary>
              <BriefParts text={proposal.brief} />
            </details>
          ) : null}
          {core ? (
            <div className="task-actions task-proposal-actions">
              <button
                type="button"
                className="task-accept"
                onClick={() => act((rpc) => rpc.call("tasks/accept", { id: proposal.id }))}
              >
                Accept
              </button>
              <button
                type="button"
                className="task-dismiss"
                onClick={() => act((rpc) => rpc.call("tasks/dismiss", { id: proposal.id }))}
              >
                Dismiss
              </button>
            </div>
          ) : null}
          {error ? (
            <p className="task-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      </td>
      <td className="task-status" />
      <td>
        <div className="task-agents">
          <span className="task-date">suggested by</span>
          <AgentChip agent={proposal.by} />
        </div>
      </td>
    </tr>
  );
}

type Editor = { mode: "add"; parent?: string } | { mode: "edit"; code: string };

/**
 * The tasks of the project as one table, nested, one row open at a time. `archive` swaps the
 * open tasks for the complete ones. A person adds, edits, completes, and reopens here. Without a core
 * connection (tests) it is read-only.
 */
export function TaskTable({
  archive,
  onArchive,
}: {
  archive: boolean;
  onArchive: (archive: boolean) => void;
}) {
  const { core, tasks, proposals, activities, openWindow } = useApp();
  const [openCode, setOpenCode] = useState<string>();
  const [editor, setEditor] = useState<Editor>();
  // A refusal belongs to the form, row, or proposal that asked, so it shows only there.
  const [failure, setFailure] = useState<{ key: string; message: string }>();
  const errorOf = (key: string) => (failure?.key === key ? failure.message : undefined);

  const rows = taskRows(
    tasks,
    activities.map((activity) => activity.agent),
    archive,
  );
  const archived = tasks.filter((task) => task.completedAt).length;
  const place = editor?.mode === "add" ? addPlace(rows, editor.parent) : undefined;
  // Suggestions are for the open table. The archive holds only what a person completed.
  const waiting = archive ? [] : proposals;
  const placed = proposalPlaces(rows, waiting);

  const reset = () => {
    setEditor(undefined);
    setFailure(undefined);
  };
  // Run a core call for `key`. A refusal shows as one plain line beside the form that asked.
  const act = async (key: string, call: (core: Core) => Promise<unknown>) => {
    if (!core) return;
    try {
      await call(core);
      reset();
    } catch (reason) {
      setFailure({ key, message: reason instanceof Error ? reason.message : String(reason) });
    }
  };

  const formRow = (key: string, depth: number, form: ReactNode) => (
    <tr key={key} className="task-form-row">
      <td colSpan={3} style={{ paddingLeft: depth * INDENT }}>
        {form}
      </td>
    </tr>
  );
  const addRow =
    editor?.mode === "add" && place
      ? formRow(
          "add",
          place.depth,
          <TaskForm
            initial={{ kind: "goal", code: "", text: "", metric: "" }}
            editing={false}
            error={errorOf("add")}
            onSubmit={({ kind, code, text, metric }) =>
              act("add", (rpc) =>
                rpc.call("tasks/create", { kind, code, text, metric, parent: editor.parent }),
              )
            }
            onCancel={reset}
          />,
        )
      : null;

  const proposalRowsAfter = (index: number) =>
    placed
      .filter((where) => where.after === index)
      .map(({ proposal, depth }) => (
        <ProposalRow
          key={proposal.id}
          proposal={proposal}
          depth={depth}
          error={errorOf(proposal.id)}
          act={(call) => act(proposal.id, call)}
        />
      ));

  const body = rows.flatMap((row, index) => {
    const { task, depth } = row;
    const done = waiting.find(
      (proposal): proposal is DoneProposal => proposal.type === "done" && proposal.code === task.code,
    );
    const open = openCode === task.code;
    const latest = task.reports.at(-1);
    const rowNode =
      editor?.mode === "edit" && editor.code === task.code ? (
        formRow(
          task.code,
          depth,
          <TaskForm
            editing
            initial={{
              kind: task.kind,
              code: codeword(task.code),
              text: task.text,
              metric: task.metric ?? "",
            }}
            error={errorOf(task.code)}
            onSubmit={({ code, text, metric }) =>
              act(task.code, async (rpc) => {
                const saved = await rpc.call("tasks/update", { code: task.code, rename: code, text, metric });
                // The open row follows the task to its new codeword.
                if (openCode === task.code) setOpenCode(saved.code);
              })
            }
            onCancel={reset}
          />,
        )
      ) : (
        <tr key={task.code} className="task-row" data-open={open || undefined}>
          <td className="task-item">
            <div style={{ paddingLeft: depth * INDENT }}>
              <button
                type="button"
                className="task-toggle"
                aria-expanded={open}
                onClick={() => {
                  reset();
                  setOpenCode(open ? undefined : task.code);
                }}
              >
                <TaskMark kind={task.kind} />
                <span className="task-code">{codeword(task.code)}</span>
                <span>{task.text}</span>
              </button>
              {task.metric ? <p className="task-sub">Optimize: {task.metric}</p> : null}
              {/* A closed row shows one line of where it stands. The open row lists everything below. */}
              {open ? null : task.outcome ? (
                <p className="task-sub">Outcome: {task.outcome}</p>
              ) : latest ? (
                <p className="task-sub">{latest.text}</p>
              ) : null}
              {open ? (
                <TaskDetail
                  task={task}
                  done={done}
                  archive={archive}
                  below={openBelow(tasks, task.code)}
                  hasBelow={tasks.some((other) => other.parent === task.code)}
                  error={errorOf(task.code)}
                  act={(call) => act(task.code, call)}
                  onAdd={() => {
                    reset();
                    setEditor({ mode: "add", parent: task.code });
                  }}
                  onEdit={() => {
                    reset();
                    setEditor({ mode: "edit", code: task.code });
                  }}
                  onCancel={reset}
                />
              ) : null}
            </div>
          </td>
          <TaskStatusCell row={row} done={done} />
          <td>
            <div className="task-agents">
              {task.agents.map((agent) => (
                <AgentChip key={agent} agent={agent} />
              ))}
            </div>
          </td>
        </tr>
      );
    return [rowNode, ...proposalRowsAfter(index), ...(index === place?.after ? [addRow] : [])];
  });
  // With no rows at all, suggestions and the add form still have a place.
  body.push(...proposalRowsAfter(-1));
  if (place && place.after < 0) body.push(addRow);

  return (
    <section className="project-section">
      <h2>
        {archive ? "Archive" : "Tasks"}
        <span className="task-header-actions">
          {waiting.length > 0 ? <span className="task-review">{waiting.length} to review</span> : null}
          {core && !archive ? (
            <button
              type="button"
              className="task-header-button"
              onClick={() => {
                reset();
                setEditor({ mode: "add" });
              }}
            >
              Add
            </button>
          ) : null}
          <button type="button" className="task-header-button" onClick={() => openWindow({ kind: "cost" })}>
            See cost
          </button>
          <button
            type="button"
            className="task-header-button"
            onClick={() => {
              reset();
              setOpenCode(undefined);
              onArchive(!archive);
            }}
          >
            {archive ? "Back" : `Archive (${archived})`}
          </button>
        </span>
      </h2>
      {body.length === 0 ? (
        <p className="project-meta">{archive ? "Nothing is complete yet." : "No tasks yet."}</p>
      ) : (
        <table className="task-table">
          <thead>
            <tr>
              <th>Task</th>
              <th>Status</th>
              <th>Agents</th>
            </tr>
          </thead>
          <tbody>{body}</tbody>
        </table>
      )}
    </section>
  );
}
