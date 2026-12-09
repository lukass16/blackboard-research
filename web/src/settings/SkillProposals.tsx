import type { SkillProposal } from "@lilac/core/protocol";
import { useCallback, useEffect, useState } from "react";
import type { Core } from "../core";

/** Skills the agent suggested, each with its how-to and Accept or Dismiss. Nothing is assigned before Accept. */
export function SkillProposalsView({
  proposals,
  onAccept,
  onDismiss,
}: {
  proposals: readonly SkillProposal[];
  onAccept: (name: string) => void;
  onDismiss: (name: string) => void;
}) {
  if (proposals.length === 0) return null;
  return (
    <section className="ctx-proposals" aria-label="Proposed skills">
      <h4 className="ctx-section">Proposed skills</h4>
      <ul className="ctx-proposal-list">
        {proposals.map((proposal) => (
          <li key={proposal.name} className="ctx-proposal">
            <div className="ctx-proposal-head">
              <span className="ctx-proposal-name">{proposal.name}</span>
              <span className="ctx-proposal-actions">
                <button type="button" className="mem-action primary" onClick={() => onAccept(proposal.name)}>
                  Accept
                </button>
                <button type="button" className="mem-action" onClick={() => onDismiss(proposal.name)}>
                  Dismiss
                </button>
              </span>
            </div>
            <p className="ctx-proposal-desc">{proposal.description}</p>
            <details className="ctx-proposal-text">
              <summary>Read</summary>
              <pre>{proposal.text}</pre>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One agent's waiting proposals from the core. Accepting also assigns the skill, which `profiles/changed` announces. */
export function SkillProposals({ core, agent }: { core: Core; agent: string }) {
  const [proposals, setProposals] = useState<SkillProposal[]>([]);
  const load = useCallback(
    () => core.call("skills/proposals", { agent }).then(setProposals, () => {}),
    [core, agent],
  );
  useEffect(() => {
    void load();
    return core.on("skills/proposals", (changed) => changed.agent === agent && void load());
  }, [core, agent, load]);

  const decide = (method: "skills/accept" | "skills/dismiss") => (name: string) =>
    void core.call(method, { agent, name }).then(setProposals, () => {});
  return (
    <SkillProposalsView
      proposals={proposals}
      onAccept={decide("skills/accept")}
      onDismiss={decide("skills/dismiss")}
    />
  );
}
