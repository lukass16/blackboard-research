import { type CostState, codeword } from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import type { Core } from "../core";
import { useApp } from "./app-context";
import { limitMeters, shareOf, usageChips } from "./cost";

/** What the core has counted, refreshed while a window shows it. A turn ends any time, so it polls. */
export function useCost(core?: Core) {
  const [state, setState] = useState<CostState>();
  useEffect(() => {
    if (!core) return;
    const load = () => void core.call("cost/read").then(setState, () => undefined);
    load();
    const timer = setInterval(load, 5_000);
    return () => clearInterval(timer);
  }, [core]);
  return state;
}

const Chips = ({ usage }: { usage: Parameters<typeof usageChips>[0] }) => (
  <span className="cost-chips">
    {usageChips(usage).map((chip) => (
      <span key={chip} className="cost-chip">
        {chip}
      </span>
    ))}
  </span>
);

/**
 * Cost of the project, or of one Task when `code` is given. Chips carry the numbers, a thin bar the Task's share of the
 * project's tokens, and a Task's own window adds how far it is toward each limit. Money shows only on an API key.
 */
export function CostBody({ state, code, now }: { state: CostState; code?: string; now: number }) {
  const used = Object.entries(state.tasks)
    .filter(([name]) => !code || name === code)
    .sort(([, a], [, b]) => b.tokens - a.tokens);
  return (
    <article className="cost-view">
      {code ? null : (
        <section className="cost-total" aria-label="Project total">
          <h2>Project</h2>
          <Chips usage={state.project} />
        </section>
      )}
      {used.length === 0 ? <p className="cost-none">Nothing used yet.</p> : null}
      <ol className="cost-tasks">
        {used.map(([name, task]) => (
          <li key={name} className="cost-task">
            <span className="cost-name">{codeword(name)}</span>
            {code ? null : (
              <span
                className="cost-bar"
                role="img"
                aria-label={`${Math.round(shareOf(task, state.project) * 100)}% of the project's tokens`}
              >
                <i style={{ width: `${shareOf(task, state.project) * 100}%` }} />
              </span>
            )}
            <Chips usage={task} />
            {code ? (
              <ul className="cost-limits" aria-label="Limits">
                {limitMeters(task, now).map((meter) => (
                  <li key={meter.label} data-near={meter.fraction >= 0.8 || undefined}>
                    <span>{meter.label}</span>
                    <span className="cost-bar">
                      <i style={{ width: `${meter.fraction * 100}%` }} />
                    </span>
                    <span className="cost-limit-text">{meter.text}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ol>
    </article>
  );
}

/** The See cost window. */
export function CostView({ code }: { code?: string }) {
  const { core } = useApp();
  const state = useCost(core);
  if (!state) return <p className="document-empty">Reading cost…</p>;
  return <CostBody state={state} code={code} now={Date.now()} />;
}
