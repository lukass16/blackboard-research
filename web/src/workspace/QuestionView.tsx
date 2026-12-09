import type { Question, QuestionCommit, QuestionDetail } from "@lilac/core/protocol";
import { useEffect, useRef, useState } from "react";
import type { Core } from "../core";
import { themeColor } from "../theme-color";
import { useApp } from "./app-context";
import { agentStyle } from "./transcript-chrome";

/** Short label for a question window: the summary, clipped. */
export function questionLabel(questions: Question[], id: string) {
  const summary = questions.find((question) => question.id === id)?.summary ?? id;
  const line = summary.replace(/\s+/g, " ").trim();
  return line.length > 32 ? `${line.slice(0, 32)}…` : line;
}

/** An item to scroll to. A fresh object per click, so clicking the same item again scrolls again. */
export type Focus = { item: string };

/** The question, its tasks and findings, and the commits on `q/<id>`. Prose only: no record file. */
export function QuestionView({ core, id, focus }: { core?: Core; id: string; focus?: Focus }) {
  const { roster } = useApp();
  const [detail, setDetail] = useState<QuestionDetail>();
  const [history, setHistory] = useState<QuestionCommit[]>([]);
  const [error, setError] = useState<string>();
  const page = useRef<HTMLDivElement>(null);
  const scrolled = useRef<Focus>(undefined);

  useEffect(() => {
    if (!core) return;
    let cancelled = false;
    let generation = 0;
    const load = () => {
      const ticket = ++generation;
      Promise.all([core.call("questions/get", { id }), core.call("questions/history", { id })]).then(
        ([next, commits]) => {
          if (cancelled || ticket !== generation) return;
          setDetail(next);
          setHistory(commits);
          setError(undefined);
        },
        (reason: unknown) => {
          if (cancelled || ticket !== generation) return;
          setError(reason instanceof Error ? reason.message : String(reason));
        },
      );
    };
    load();
    // A turn commit on this branch reloads the tasks and the history.
    const unsubscribe = core.on("questions/updated", (update) => {
      if (update.id === id) load();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [core, id]);

  // Scroll once per click, after the records have loaded. A reload from a new commit leaves the scroll alone.
  useEffect(() => {
    if (!detail || !focus || scrolled.current === focus) return;
    scrolled.current = focus;
    for (const element of page.current?.querySelectorAll("[data-item]") ?? []) {
      if (element.getAttribute("data-item") === focus.item) element.scrollIntoView({ block: "center" });
    }
  }, [detail, focus]);

  if (error) return <p className="document-empty">{error}</p>;
  if (!detail) return null;

  return (
    <article className="note question-view">
      <div className="q-page" ref={page}>
        <p className="q-meta">{detail.question.status}</p>
        <h1>{detail.question.summary}</h1>
        {detail.tasks.map(({ task, findings }) => (
          <section key={task.id} className="q-task" data-item={`task:${task.id}`}>
            <p className="q-meta">{task.status}</p>
            <h2>{task.summary}</h2>
            {findings.length === 0 ? (
              <p className="q-meta">No finding yet.</p>
            ) : (
              findings.map((finding) => (
                <p key={finding.id} data-item={`finding:${finding.id}`}>
                  {finding.summary}
                </p>
              ))
            )}
          </section>
        ))}
        <h2 className="q-label">History</h2>
        <ul className="q-history">
          <li className="q-history-head">
            <span>Agent</span>
            <span>Task</span>
            <span>Status</span>
            <span>Time</span>
          </li>
          {history.map((commit) => {
            // A name off the roster has no color and stays plain.
            const color = roster.find((member) => member.name === commit.agent)?.color;
            return (
              <li key={commit.hash}>
                <span
                  className={color ? "agent-mark" : undefined}
                  style={color ? agentStyle(themeColor(color)) : undefined}
                >
                  {commit.agent ?? ""}
                </span>
                <span>{commit.task ?? ""}</span>
                <span>{commit.status ?? ""}</span>
                <time dateTime={commit.date}>{formatWhen(commit.date)}</time>
              </li>
            );
          })}
        </ul>
      </div>
    </article>
  );
}

function formatWhen(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
