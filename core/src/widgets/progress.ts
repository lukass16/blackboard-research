import { escapeHtml } from "./html.js";
import type { Base, Kind, WidgetOp } from "./model.js";

/** Progress on ongoing work: a few named stages, each todo, active or done. There is no percent. */

export type StageState = "todo" | "active" | "done";
export type Stage = { id: string; label: string; state: StageState };
export type Progress = Base & { kind: "progress"; stages: Stage[] };

export const MAX_STAGES = 20;
const STATES: StageState[] = ["todo", "active", "done"];
const UPDATE_MAX = 200;

/** What a viewer shows about the work. `current` is the stage to name: the active one, else the next to do. */
export function progressStatus(progress: Pick<Progress, "stages">) {
  const { stages } = progress;
  const active = stages.find((stage) => stage.state === "active");
  const complete = stages.length > 0 && stages.every((stage) => stage.state === "done");
  return {
    status: complete ? ("complete" as const) : active ? ("active" as const) : ("idle" as const),
    current: complete ? undefined : (active ?? stages.find((stage) => stage.state === "todo")),
    done: stages.filter((stage) => stage.state === "done").length,
  };
}

const label = (value: unknown) => {
  if (typeof value !== "string" || !value.trim())
    throw new Error("A stage `label` must be a non-empty string.");
  return value.trim();
};

const state = (value: unknown): StageState => {
  if (!STATES.includes(value as StageState))
    throw new Error(`A stage state is one of ${STATES.join(", ")}, not ${JSON.stringify(value)}.`);
  return value as StageState;
};

/** The stage an op means: by id (`s2`) or by its label, in any case. */
function stageOf(progress: Progress, name: unknown) {
  const wanted = String(name).trim().toLowerCase();
  const found = progress.stages.find((stage) => stage.id === wanted || stage.label.toLowerCase() === wanted);
  if (!found)
    throw new Error(
      `No stage "${String(name)}". Stages: ${progress.stages.map((stage) => `${stage.id} ${stage.label}`).join(", ")}.`,
    );
  return found;
}

const nextId = (stages: Stage[]) =>
  `s${Math.max(0, ...stages.map((stage) => Number(stage.id.slice(1)) || 0)) + 1}`;

export const progressKind: Kind<Progress> = {
  create(data) {
    const given = (data ?? {}) as { stages?: unknown };
    if (!Array.isArray(given.stages) || given.stages.length === 0)
      throw new Error(
        'Progress needs `data.stages`: a list of stage names, like ["Collect", "Train", "Check"].',
      );
    if (given.stages.length > MAX_STAGES) throw new Error(`Progress holds at most ${MAX_STAGES} stages.`);
    const stages: Stage[] = [];
    for (const value of given.stages) {
      const each =
        typeof value === "string" ? { label: value } : (value as { label?: unknown; state?: unknown });
      stages.push({
        id: nextId(stages),
        label: label(each?.label),
        state: each?.state === undefined ? "todo" : state(each.state),
      });
    }
    // Work that was just announced has begun, so the first stage is the one in hand.
    const first = stages[0];
    if (first && stages.every((stage) => stage.state === "todo")) first.state = "active";
    return { stages };
  },

  apply(progress, op: WidgetOp) {
    switch (op.op) {
      case "stage": {
        const stage = stageOf(progress, op.stage);
        const next = state(op.state);
        return {
          widget: {
            ...progress,
            stages: progress.stages.map((each) => (each === stage ? { ...each, state: next } : each)),
          },
          log: `${stage.label}: ${next}`,
        };
      }
      case "add_stage": {
        if (progress.stages.length >= MAX_STAGES)
          throw new Error(`Progress holds at most ${MAX_STAGES} stages.`);
        const added: Stage = { id: nextId(progress.stages), label: label(op.label), state: "todo" };
        const after =
          op.after === undefined
            ? progress.stages.length - 1
            : progress.stages.indexOf(stageOf(progress, op.after));
        const stages = [...progress.stages];
        stages.splice(after + 1, 0, added);
        return { widget: { ...progress, stages }, log: `Added stage ${added.label}` };
      }
      case "update": {
        if (typeof op.text !== "string" || !op.text.trim()) throw new Error("`text` is a line of news.");
        if (op.text.length > UPDATE_MAX) throw new Error(`An update is at most ${UPDATE_MAX} characters.`);
        return { widget: progress, log: op.text.trim() };
      }
      default:
        throw new Error(`Unknown progress op "${op.op}". Ops: title, stage, add_stage, update.`);
    }
  },

  html(progress) {
    const mark = { done: "done", active: "in progress", todo: "to do" };
    const items = progress.stages
      .map((stage) => `<li>${escapeHtml(stage.label)}: ${mark[stage.state]}</li>`)
      .join("\n");
    return `<ol>\n${items}\n</ol>`;
  },

  describe(progress) {
    const { status, current, done } = progressStatus(progress);
    const head = `progress ${progress.id}, "${progress.title}", ${status}${current ? `, now ${current.label}` : ""}, ${done} of ${progress.stages.length} stages done`;
    return [head, ...progress.stages.map((stage) => `${stage.id} | ${stage.label} | ${stage.state}`)].join(
      "\n",
    );
  },

  valid: (value) => Array.isArray(value.stages),
};
