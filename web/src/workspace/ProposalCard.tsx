import { type AgentProposal, unusedAgentColor } from "@lilac/core/protocol";
import { useState } from "react";
import { themeColor } from "../theme-color";
import { useApp } from "./app-context";
import { HARNESS_LABEL } from "./channel";
import { agentStyle } from "./transcript-chrome";

/**
 * The coordinator's suggestion of a new agent, under its line in the channel. Nothing exists until
 * the person presses Create. Edit opens the new-agent window prefilled. Dismiss closes the card.
 */
export function ProposalCard({ id }: { id: string }) {
  const { agentProposals, roster, answerProposal } = useApp();
  const [error, setError] = useState<string>();
  const proposal = agentProposals.find((other) => other.id === id);
  if (!proposal) return null;
  const { draft } = proposal;
  // The agent's color is its identity, so it shows before the agent exists.
  const color = themeColor(draft.color ?? unusedAgentColor(roster.map((member) => member.color)));
  const answer = (choice: "create" | "edit" | "dismiss") => {
    setError(undefined);
    answerProposal(proposal.id, choice).catch((reason: unknown) =>
      setError(reason instanceof Error ? reason.message : String(reason)),
    );
  };
  return (
    <div className="proposal-card" data-status={proposal.status} style={agentStyle(color)}>
      <div className="proposal-head">
        <span className="channel-dot" aria-hidden="true" />
        <span className="proposal-name">{draft.name}</span>
        <span className="proposal-kind">New agent</span>
      </div>
      {draft.role ? <p className="proposal-role">{draft.role}</p> : null}
      <div className="proposal-chips">
        <ProposalChips proposal={proposal} />
      </div>
      {proposal.status === "pending" ? (
        <div className="proposal-actions">
          <button type="button" className="proposal-btn proposal-create" onClick={() => answer("create")}>
            Create
          </button>
          <button type="button" className="proposal-btn" onClick={() => answer("edit")}>
            Edit
          </button>
          <button type="button" className="proposal-btn" onClick={() => answer("dismiss")}>
            Dismiss
          </button>
        </div>
      ) : (
        <p className="proposal-done">{proposal.status === "created" ? "Created" : "Dismissed"}</p>
      )}
      {error ? <p className="proposal-error">{error}</p> : null}
    </div>
  );
}

function ProposalChips({ proposal }: { proposal: AgentProposal }) {
  const { draft } = proposal;
  const chips = [
    HARNESS_LABEL[draft.harness],
    ...(draft.model ? [draft.model] : []),
    ...proposal.skills.map((ref) => ref.replace(/^[a-z]+\//, "")),
    ...proposal.graphs.map((name) => name.replace(/^personal:/, "")),
  ];
  return chips.map((chip) => (
    <span key={chip} className="proposal-chip">
      {chip}
    </span>
  ));
}
