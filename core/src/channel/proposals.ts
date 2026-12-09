import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { normalizeGraphs } from "../profiles/graphs.js";
import { type AgentDraft, type AgentProposal, type RosterMember, unusedAgentColor } from "../protocol.js";
import { normalizeSkills } from "../skills/library.js";
import { applyAgentCreate } from "./edit-agent.js";

/** Waiting and answered proposals, one JSON file. Tracked by git like `tasks.json`. */
export const PROPOSALS_FILE = path.join(".lilac", "proposals.json");

// Like task proposals: the lead cannot flood the channel with cards.
export const PENDING_MAX = 3;

/** What a proposal is checked against: the roster, and the skills and graphs that exist. */
export type ProposalContext = {
  members: readonly RosterMember[];
  skills: readonly string[];
  graphs: readonly string[];
};

/** The coordinator's suggestions for new agents. Proposing changes nothing else; a person accepts or dismisses. */
export class AgentProposals {
  constructor(
    private proposals: AgentProposal[],
    private readonly save: (all: AgentProposal[]) => Promise<void> | void,
    private readonly now: () => number = Date.now,
  ) {}

  list(): AgentProposal[] {
    return structuredClone(this.proposals);
  }

  get(id: string): AgentProposal {
    const proposal = this.proposals.find((other) => other.id === id);
    if (!proposal) throw new Error("No such proposal");
    return structuredClone(proposal);
  }

  /** Check a proposal with the rules of a manual create, so a bad one is refused to the lead with the reason. */
  async propose(
    input: {
      by: string;
      draft: AgentDraft;
      skills?: string[];
      graphs?: string[];
      reason: string;
      thread?: string;
    },
    context: ProposalContext,
  ): Promise<{ id: string; note: string }> {
    const lead = context.members.find((member) => member.coordinator);
    if (lead?.name !== input.by)
      throw new Error("Only the coordinator proposes agents. Ask it with ask_agent.");
    const reason = input.reason.trim();
    if (!reason) throw new Error("Need a reason");
    const pending = this.proposals.filter((other) => other.status === "pending");
    if (pending.length >= PENDING_MAX)
      throw new Error(`${PENDING_MAX} proposals are already waiting. Wait for the person to answer them.`);
    const name = input.draft.name.trim();
    const key = name.toLowerCase();
    if (this.proposals.some((other) => other.status !== "created" && other.draft.name.toLowerCase() === key))
      throw new Error(`${name} is already proposed or was dismissed. Pick another name.`);
    // Throws on a bad name, a duplicate, or an effort the harness cannot use.
    applyAgentCreate(context.members, input.draft);
    const skills = normalizeSkills(input.skills ?? []);
    const graphs = normalizeGraphs(input.graphs ?? []);
    const missingSkill = skills.find((ref) => !context.skills.includes(ref));
    if (missingSkill)
      throw new Error(`No skill ${missingSkill}. Available: ${context.skills.join(", ") || "none"}`);
    const missingGraph = graphs.find((ref) => !context.graphs.includes(ref));
    if (missingGraph)
      throw new Error(`No graph ${missingGraph}. Available: ${context.graphs.join(", ") || "none"}`);
    const proposal: AgentProposal = {
      id: randomUUID().slice(0, 8),
      by: input.by,
      at: this.now(),
      status: "pending",
      // The color is the agent's identity, so it is fixed now: the card and the created agent match.
      draft: {
        ...input.draft,
        name,
        color:
          input.draft.color?.trim() ||
          unusedAgentColor(
            [...context.members, ...pending.map((other) => other.draft)].map((item) => item.color ?? ""),
          ),
      },
      skills,
      graphs,
      reason,
      ...(input.thread ? { thread: input.thread } : {}),
    };
    this.proposals.push(proposal);
    await this.save(this.list());
    return {
      id: proposal.id,
      note: "Waiting for a person to confirm it. Say so in one short line and end your turn.",
    };
  }

  /** Mark a pending proposal answered. An answered one stays, so the card shows what happened. */
  async resolve(id: string, status: "created" | "dismissed", draft?: AgentDraft) {
    const proposal = this.proposals.find((other) => other.id === id);
    if (!proposal) throw new Error("No such proposal");
    if (proposal.status !== "pending") throw new Error(`Already ${proposal.status}`);
    proposal.status = status;
    if (draft) proposal.draft = draft;
    await this.save(this.list());
  }
}

/** Read `.lilac/proposals.json` and keep it current. A missing or torn file is no proposals. */
export async function openAgentProposals(root: string, onChange: (all: AgentProposal[]) => void) {
  const file = path.join(root, PROPOSALS_FILE);
  let saved: AgentProposal[] = [];
  try {
    const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
    if (Array.isArray(parsed)) saved = parsed as AgentProposal[];
  } catch {
    // A new project, or a crash left a partial file. Starting empty beats refusing to open.
  }
  return new AgentProposals(saved, async (all) => {
    await mkdir(path.dirname(file), { recursive: true });
    // Written beside the file, then renamed, so a crash never leaves half a file.
    await writeFile(`${file}.tmp`, JSON.stringify(all, null, 2));
    await rename(`${file}.tmp`, file);
    onChange(all);
  });
}
