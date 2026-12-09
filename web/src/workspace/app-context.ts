import type {
  AgentActivity,
  AgentNode,
  AgentProposal,
  ArtefactEntry,
  ChannelMessage,
  ResearchGraph,
  RosterMember,
  RosterState,
  Run,
  Skill,
  TraceEvent,
  TrackedTask,
  TrackedTaskProposal,
} from "@lilac/core/protocol";
import { createContext, useContext } from "react";
import type { Core } from "../core";
import type { AddresseeGesture } from "./addressee-selection";
import type { InspectTarget } from "./inspect";
import type { Turn } from "./turns";
import type { WindowParams } from "./windows";

/**
 * What a window's view needs from the app: the core connection, the live project state, and the way
 * to open other windows. Dockview renders windows outside App's prop tree, so they read it from here.
 */
export type AppData = {
  core?: Core;
  project: string;
  experimental: boolean;
  agents: string[];
  // One roster for the chat and the Agents window. App loads `agents/roster`; views do not fetch it again.
  roster: RosterMember[];
  // Anchor of the addressee selection. The sidebar and the hub highlight every name in `addressees`.
  focusedAgent: string;
  // Who the next message is for. The composer chips and the graph ring read this.
  addressees: string[];
  selectAddressees: (gesture: AddresseeGesture) => void;
  turns: Turn[];
  trace: TraceEvent[];
  // The channel's messages, oldest first. The Agents window draws the recent ones as arrows.
  channelMessages: ChannelMessage[];
  // The agent tree: each turn, the subagents it started, and delegated turns.
  agentNodes: AgentNode[];
  runs: Run[];
  // Tasks, oldest first, complete ones included.
  tasks: TrackedTask[];
  // What agents suggested, waiting for a person to accept or dismiss.
  proposals: TrackedTaskProposal[];
  skills: Skill[];
  // New agents the coordinator proposed. Each shows a confirm card in the channel.
  agentProposals: AgentProposal[];
  // Create or dismiss a proposal now, or open the new-agent window prefilled. Rejects with the core's reason.
  answerProposal: (id: string, answer: "create" | "edit" | "dismiss") => Promise<void>;
  graph?: ResearchGraph;
  // Notes an agent changed and the user has not reviewed: path → the note before the edits.
  reviews: Record<string, string>;
  resolveReview: (path: string, unreviewed: string | undefined) => void;
  talkTo: (agent: string) => void;
  // Open a thread in the Channel pane. Without an id, back to the channel.
  openThread: (id?: string) => void;
  // Open the live detail for a working agent. Idle clicks do not call this.
  openActivity: (agent: string) => void;
  // The shared fold of `trace`. Views can also call `foldActivity` on the trace they already hold.
  activities: AgentActivity[];
  // The project's artefacts, newest first. Empty until the first list arrives.
  artefacts: ArtefactEntry[];
  // Which saved roster the team came from. The Agents window shows it and opens the Roster window.
  rosterState?: RosterState;
  // Open the agent modal in create mode.
  newAgent: () => void;
  openWindow: (params: WindowParams) => void;
  // One artefact, or the artefact list without a path. It opens in the sidebar unless one is already central.
  openArtefact: (path?: string) => void;
  // Close the artefact wherever it is. A central one gives the column back to the chat.
  closeArtefact: () => void;
  // A project file: PDFs become tabs of the one PDF viewer (or a separate window with `newWindow`), HTML
  // opens as an artefact, the rest in a file window.
  openFile: (path: string, newWindow?: boolean) => void;
  // Close a PDF viewer tab; the last one closes the viewer.
  closeTab: (path: string) => void;
  openRun: (id: string) => void;
  openQuestion: (id: string, item?: string) => void;
  // Open what a text points at: a file, a run, a finding, a source.
  openReference: (target: InspectTarget) => void;
  // Forget the saved layout and go back to the default panes.
  resetLayout: () => void;
};

export const AppContext = createContext<AppData | undefined>(undefined);

export function useApp(): AppData {
  const app = useContext(AppContext);
  if (!app) throw new Error("useApp needs an AppContext provider");
  return app;
}
