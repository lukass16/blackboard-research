import type { EvidenceLine, TaskVerdict, TrackedTask } from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import { useApp } from "./app-context";

/** The checker's numbers: how many items were checked, how many hard ones fail, how many only warn. */
export function countEvidence(lines: readonly EvidenceLine[]) {
  return {
    checked: lines.length,
    fail: lines.filter((line) => line.state === "fail").length,
    warn: lines.filter((line) => line.state === "warn").length,
  };
}

/**
 * What the checker and the critic made of a report, under its title. The verdicts are saved on the task and
 * dropped when the report is written again, so a report with none reads "Not reviewed". The counts are the
 * checker's own tool run now, so they follow the papers as they are.
 */
export function ReviewStrip({ task }: { task: TrackedTask }) {
  const { core } = useApp();
  const [lines, setLines] = useState<EvidenceLine[]>();
  const [open, setOpen] = useState<"check" | "critic">();
  const reportAt = task.researchReport?.at;

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new report is a new check
  useEffect(() => {
    let live = true;
    core?.call("tasks/checkReport", { code: task.code }).then(
      (result) => live && setLines(result),
      () => live && setLines(undefined),
    );
    return () => {
      live = false;
    };
  }, [core, task.code, reportAt]);

  const verdicts = [
    ["check", "Checker", task.review?.check],
    ["critic", "Critic", task.review?.critic],
  ] as const;
  const given = verdicts.flatMap(([role, label, verdict]) => (verdict ? [{ role, label, verdict }] : []));
  const counts = lines && countEvidence(lines);
  const shown = given.find((item) => item.role === open)?.verdict;

  return (
    <section className="review-strip" aria-label="Review">
      <div className="review-chips">
        {given.length === 0 ? <span className="review-none">Not reviewed</span> : null}
        {given.map(({ role, label, verdict }) => (
          <VerdictChip
            key={role}
            label={label}
            verdict={verdict}
            expanded={open === role}
            onClick={() => setOpen(open === role ? undefined : role)}
          />
        ))}
        {counts && counts.checked > 0 ? (
          <span className="review-counts">
            <span className="review-count">{counts.checked} checked</span>
            <span className="review-count" data-signal={counts.fail > 0 ? "fail" : undefined}>
              {counts.fail} failing
            </span>
            <span className="review-count" data-signal={counts.warn > 0 ? "warn" : undefined}>
              {counts.warn} warning{counts.warn === 1 ? "" : "s"}
            </span>
          </span>
        ) : null}
      </div>
      {shown ? <p className="review-text">{shown.text}</p> : null}
    </section>
  );
}

/** One judge's verdict as a chip: its role, the word, and the model that gave it. Click for its reasons. */
function VerdictChip({
  label,
  verdict,
  expanded,
  onClick,
}: {
  label: string;
  verdict: TaskVerdict;
  expanded: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="review-chip"
      data-verdict={verdict.verdict}
      aria-expanded={expanded}
      title={`${verdict.by}, ${verdict.model ?? "default model"}`}
      onClick={onClick}
    >
      <span className="review-role">{label}</span>
      <span className="review-word">{verdict.verdict === "approve" ? "approved" : "revise"}</span>
      {verdict.model ? <span className="review-by">{verdict.model}</span> : null}
    </button>
  );
}
