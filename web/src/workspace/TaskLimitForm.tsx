import type { TaskLimit, TrackedTask } from "@lilac/core/protocol";
import { useState } from "react";
import { useApp } from "./app-context";
import { useCost } from "./CostView";

const MILLION = 1_000_000;

/**
 * A Task's own limit: tokens (in millions, M), dollars on an API key, and days. A field left empty keeps the
 * default, shown as its placeholder. Only a person sets it. At the limit a workflow pauses and asks to continue.
 */
export function TaskLimitForm({
  task,
  onSave,
  onCancel,
}: {
  task: TrackedTask;
  onSave: (limit: TaskLimit | null) => void;
  onCancel: () => void;
}) {
  const { core } = useApp();
  const defaults = useCost(core)?.defaults;
  const [tokens, setTokens] = useState(task.limit?.tokens ? String(task.limit.tokens / MILLION) : "");
  const [usd, setUsd] = useState(task.limit?.usd ? String(task.limit.usd) : "");
  const [days, setDays] = useState(task.limit?.days ? String(task.limit.days) : "");

  // The fields that hold a number become the limit. None at all is the default again.
  const submit = () => {
    const limit: TaskLimit = {
      ...(Number(tokens) > 0 ? { tokens: Number(tokens) * MILLION } : {}),
      ...(Number(usd) > 0 ? { usd: Number(usd) } : {}),
      ...(Number(days) > 0 ? { days: Number(days) } : {}),
    };
    onSave(Object.keys(limit).length > 0 ? limit : null);
  };

  const field = (label: string, value: string, set: (value: string) => void, placeholder?: string) => (
    <label className="task-limit-field">
      <span>{label}</span>
      <input
        type="number"
        min="0"
        value={value}
        placeholder={placeholder}
        aria-label={label}
        onChange={(event) => set(event.target.value)}
      />
    </label>
  );
  return (
    <form
      className="task-form"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="task-limit-fields">
        {field("Tokens (M)", tokens, setTokens, defaults ? String(defaults.tokens / MILLION) : undefined)}
        {field("Dollars (key)", usd, setUsd, defaults ? String(defaults.usd) : undefined)}
        {field("Days", days, setDays, defaults ? String(defaults.days) : undefined)}
      </div>
      <div className="task-actions">
        <button type="submit">Save</button>
        <button type="button" onClick={() => onSave(null)}>
          Use defaults
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
