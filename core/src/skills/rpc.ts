import type { Handlers } from "../server.js";
import { acceptProposal, dismissProposal, listProposals, proposeSkill } from "./proposed.js";

/**
 * The core's side of `propose_skill`, and the agent window's Accept and Dismiss. `canonical` turns a name into its
 * roster spelling and refuses a non-member. `notify` tells views that an agent's proposals or profile changed.
 */
export function skillProposalHandlers(
  root: string,
  canonical: (name: string) => string,
  notify: (event: "skills/proposals" | "profiles/changed", agent: string) => void,
): Pick<Handlers, "skills/propose" | "skills/proposals" | "skills/accept" | "skills/dismiss"> {
  return {
    "skills/propose": async ({ agent, ...draft }) => {
      const owner = canonical(agent);
      const proposal = await proposeSkill(root, owner, draft);
      notify("skills/proposals", owner);
      return proposal;
    },
    "skills/proposals": ({ agent }) => listProposals(root, canonical(agent)),
    "skills/accept": async ({ agent, name }) => {
      const owner = canonical(agent);
      await acceptProposal(root, owner, name);
      notify("profiles/changed", owner);
      notify("skills/proposals", owner);
      return listProposals(root, owner);
    },
    "skills/dismiss": async ({ agent, name }) => {
      const owner = canonical(agent);
      await dismissProposal(root, owner, name);
      notify("skills/proposals", owner);
      return listProposals(root, owner);
    },
  };
}
