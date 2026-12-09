import { foldActivity } from "@lilac/core/activity";
import { foldThreads } from "@lilac/core/channel-threads";
import type {
  AgentDraft,
  AgentNode,
  AgentProposal,
  HarnessCatalog,
  Methods,
  Question,
  ResearchGraph,
  RosterMember,
  Run,
  Skill,
  TasksState,
  TraceEvent,
  TrackedTask,
  TrackedTaskProposal,
} from "@lilac/core/protocol";
import { type CSSProperties, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isTyping, newestNewArtefact } from "./artefacts/auto-open";
import { type Placement, placementForOpen } from "./artefacts/placement";
import { useArtefacts } from "./artefacts/use-artefacts";
import { useCore } from "./core";
import { setSources } from "./editor/sources";
import { Guide } from "./Guide";
import { useGraphList } from "./graph/GraphList";
import { giveGraph, showGraph } from "./graph/use-graph";
import type { Project } from "./home/bridge";
import { beginPlanLogin, PlanLoginBridge, PlanLoginProvider, triggerLoginWatch } from "./plan-login";
import { useRosterState } from "./roster/use-roster";
import { placedOn, useSyncPlacement } from "./settings/AgentPlacement";
import { EditAgent } from "./settings/EditAgent";
import { loadPrefs, type Prefs, savePrefs } from "./settings/prefs";
import { type SettingsSectionId, SettingsWindow, settingsLinkFromSearch } from "./settings/SettingsWindow";
import { Icon } from "./shell/Icon";
import { PaneFrame } from "./shell/PaneFrame";
import { dragWidth, PaneGutter } from "./shell/PaneGutter";
import { PaneToggle } from "./shell/PaneToggles";
import { PaneSlot } from "./shell/pane-slot";
import {
  AgentsPane,
  ArtefactsPane,
  FilesPane,
  KnowledgePane,
  ProjectsButton,
  ThreadsPane,
} from "./shell/Sidebar";
import { shortcutText } from "./shell/Tooltip";
import { WindowLauncher } from "./shell/WindowLauncher";
import { viewerKind } from "./viewers/viewer-kind";
import { ActivityPanel, useNow } from "./workspace/activity-panel";
import {
  type AddresseeGesture,
  type AddresseeSelection,
  addresseeGesture,
  defaultAddressees,
  selectAddressee,
} from "./workspace/addressee-selection";
import { AppContext, type AppData } from "./workspace/app-context";
import { ChatDrop } from "./workspace/attachments-ui";
import { ChatView } from "./workspace/ChatView";
import { Composer } from "./workspace/Composer";
import { applyChannelEvent, type ChannelState, EMPTY_CHANNEL, mergeHistory } from "./workspace/channel";
import { middleEllipsis } from "./workspace/chat";
import type { Reveal } from "./workspace/FileTree";
import { visibleAgents } from "./workspace/features";
import type { InspectTarget } from "./workspace/inspect";
import {
  fitShell,
  GUTTER,
  paneDragMax,
  SIDEBAR_WIDTH,
  togglePane,
  WORKSPACE_WIDTH,
  workspaceWishReopenForHeader,
} from "./workspace/layout";
import {
  type Area,
  type BUILTIN_TITLES,
  closePane,
  EMPTY_PROJECT_PANES,
  isSidebarSection,
  mainPane,
  openPane,
  type PaneId,
  type PaneLayout,
  type PaneState,
  panesIn,
  panesKey,
  parsePanes,
  resetStack,
  resizeStack,
  toggleMinimized,
} from "./workspace/panes";
import { questionLabel } from "./workspace/QuestionView";
import { runLabel, stateText } from "./workspace/RunMonitor";
import { adoptTerminal, closeTerminal } from "./workspace/Terminal";
import { ThreadHeader } from "./workspace/ThreadHeader";
import { threadList } from "./workspace/thread-list";
import { turnsFrom } from "./workspace/turns";
import { useLayout } from "./workspace/use-layout";
import { WindowView } from "./workspace/WindowViews";
import {
  closeViewerTab,
  isExperimentalKind,
  isHiddenKind,
  type OpenWindow,
  openViewerTab,
  type ViewerTabs,
  type WindowParams,
  windowId,
} from "./workspace/windows";

// Dev-only `?preview=1` stand-in. Production replaces the import with null, so it is not bundled.
const previewSearch = import.meta.env.DEV ? new URLSearchParams(window.location.search) : null;
const previewChannel = previewSearch?.has("preview") ?? false;
const previewProposal = previewSearch?.has("proposal") ?? false;
const previewChips = previewSearch?.has("chips") ?? false;
const previewQuote = previewSearch?.has("quote") ?? false;
const previewDrop = previewSearch?.has("drop") ?? false;
// `?threads=N`: exactly N fixture threads in the sidebar list.
const previewThreadCount = Number(previewSearch?.get("threads") ?? Number.NaN);
const loadPreview = import.meta.env.DEV ? () => import("./workspace/channel-preview") : null;

/**
 * Agent window, three regions: a sidebar (agents, files, settings), the one project channel
 * with its composer docked below, and a workspace of tiling windows (notes, terminal, agent graph…).
 * Unfinished views hide behind the Experimental pref.
 * `project`, `onHome`, `coreError` and `onRestart` come from the desktop shell; a browser has none.
 */
/** A proposal as a roster row, so the new-agent window opens prefilled with it. */
function proposalMember({ draft }: AgentProposal): RosterMember {
  return { ...draft, role: draft.role ?? "", color: draft.color ?? "", coordinator: false };
}

export function App({
  project,
  onHome,
  coreError,
  onRestart,
  opened,
}: {
  project?: Project;
  onHome?: () => void;
  coreError?: string;
  onRestart?: () => void;
  // An HTML file of this project opened from outside (Finder). `seq` makes a repeat of the same file count.
  opened?: { path: string; seq: number };
}) {
  const core = useCore();
  const [health, setHealth] = useState<Methods["health"]["result"]>();
  const [files, setFiles] = useState<string[]>([]);
  const [symlinks, setSymlinks] = useState<string[]>([]);
  const [reveal, setReveal] = useState<Reveal>();
  // One search box filters both the Agents and the Files panes.
  const [query, setQuery] = useState("");
  // `?settings=accounts` (and `focus=permission`) opens that section on load.
  const linkedSettings = settingsLinkFromSearch(window.location.search);
  const [settingsOpen, setSettingsOpen] = useState(linkedSettings !== null);
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>(
    linkedSettings?.section ?? "general",
  );
  const [settingsFocus, setSettingsFocus] = useState<"permission" | undefined>(linkedSettings?.focus);
  // The agent modal. Create has no name yet. Edit names the member being changed.
  // A create opened from a proposal carries its id, so Save accepts that proposal with the edited draft.
  const [agentEditor, setAgentEditor] = useState<
    { mode: "edit"; name: string } | { mode: "create"; proposal?: string } | null
  >(null);
  const [agentProposals, setAgentProposals] = useState<AgentProposal[]>([]);
  const [agentCatalog, setAgentCatalog] = useState<HarnessCatalog[]>([]);
  // Browser prefs live here so Settings, the toggles, and the first-open guide all see one copy.
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [guideOpen, setGuideOpen] = useState(!prefs.guideSeen && !previewChannel);
  const { experimental } = prefs;
  // Window open/close reads this during dockview callbacks, which close over the first render.
  // A pick, a pull or a restore swaps the whole team, so the lists read it again.
  useEffect(() => {
    if (!core) return;
    return core.on("roster/changed", () => {
      void core.call("agents/roster").then(setRoster);
      void core.call("agents/list").then(setAgents);
    });
  }, [core]);

  const experimentalRef = useRef(experimental);
  experimentalRef.current = experimental;
  // The composer fills this. The chat column drop target calls it.
  const attachFiles = useRef<((files: File[]) => void) | null>(null);
  const [agents, setAgents] = useState<string[]>([]);
  // A connected core uses `agents/roster` and `channel/event`. Dev preview replaces both once it loads.
  const [roster, setRoster] = useState<RosterMember[]>([]);
  const [rosterState] = useRosterState(core);
  const [placement] = useSyncPlacement(core);
  const [channel, setChannel] = useState<ChannelState>(EMPTY_CHANNEL);
  const [preview, setPreview] = useState<{ roster: RosterMember[]; channel: ChannelState } | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [graph, setGraph] = useState<ResearchGraph>();
  // Who the sidebar and the agent graph focus. The channel itself is shared.
  const [picked, setPicked] = useState<AddresseeSelection>();
  // Bumps on a click so the composer drops @mentions that click deselected.
  const [selectionRev, setSelectionRev] = useState(0);
  const [activityAgent, setActivityAgent] = useState<string | null>(null);
  // The thread open in the Channel pane. None shows the channel itself.
  const [threadId, setThreadId] = useState<string | undefined>(previewSearch?.get("thread") ?? undefined);
  const [runs, setRuns] = useState<Run[]>([]);
  // Every task, complete ones too. The project page splits them; the composer offers the open ones.
  const [tasks, setTasks] = useState<TrackedTask[]>([]);
  // What agents suggested, waiting for a person.
  const [proposals, setProposals] = useState<TrackedTaskProposal[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [notices, setNotices] = useState<string[]>([]);
  // Last state seen per run, to notice when one stops running.
  const runStates = useRef(new Map<string, Run["state"]>());
  const [trace, setTrace] = useState<TraceEvent[]>([]);
  const [agentNodes, setAgentNodes] = useState<AgentNode[]>([]);
  // Notes an agent changed and the user has not reviewed: path → the note before the edits.
  const [reviews, setReviews] = useState<Record<string, string>>({});
  const projectId = project?.path ?? health?.project;
  // The explorer's "show ignored files" switch reads through this. Stable, so it is not re-asked on every render.
  const listIgnored = useCallback(
    (dir?: string) => core?.call("files/ignored", { dir }) ?? Promise.resolve([]),
    [core],
  );
  const layout = useLayout(projectId);
  // One list for the sidebar group and the Artefacts window.
  const artefacts = useArtefacts(core);
  const graphs = useGraphList(core);
  const { sidebarWidth, workspaceWidth } = layout;

  // Pane layout: which pane (the channel, the lists, each open tool) is in which area. Saved per project.
  const [panes, setPanes] = useState<PaneLayout>(() =>
    projectId ? parsePanes(localStorage.getItem(panesKey(projectId))) : EMPTY_PROJECT_PANES,
  );
  // Readable synchronously, so two quick opens build on each other.
  const panesRef = useRef(panes);
  const changePanes = useCallback((next: PaneLayout) => {
    panesRef.current = next;
    setPanes(next);
  }, []);
  // A project id that arrives after the first render (a plain browser) loads its saved layout then.
  const panesFor = useRef(projectId);
  useEffect(() => {
    if (!projectId || panesFor.current === projectId) return;
    panesFor.current = projectId;
    changePanes(parsePanes(localStorage.getItem(panesKey(projectId))));
  }, [projectId, changePanes]);
  useEffect(() => {
    if (projectId) localStorage.setItem(panesKey(projectId), JSON.stringify(panes));
  }, [projectId, panes]);
  // Per pane, two persistent elements: the body its content is portaled into and the header slot for the
  // view's own controls. PaneFrame adopts both, so moving a pane never remounts its view.
  const elements = useRef(new Map<string, { host: HTMLElement; slot: HTMLElement }>());
  const elementsOf = (id: string) => {
    let found = elements.current.get(id);
    if (!found) {
      const host = document.createElement("div");
      host.className = "pane-host";
      const slot = document.createElement("span");
      slot.className = "pane-slot";
      found = { host, slot };
      elements.current.set(id, found);
    }
    return found;
  };
  // Session only: the pane drawn over the whole window. The layout under it is untouched, so restoring is exact.
  const [maximized, setMaximized] = useState<PaneId>();
  const maxPane = panes.find((item) => item.id === maximized && !item.minimized);
  useEffect(() => {
    if (!maxPane) return;
    // Esc restores, unless a field or the terminal (where Esc means something) has focus.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || isTyping(document.activeElement)) return;
      if (document.activeElement?.closest(".xterm")) return;
      setMaximized(undefined);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [maxPane]);
  const leftPanes = panesIn(panes, "left").filter((item) => item !== maxPane);
  const rightPanes = panesIn(panes, "right").filter((item) => item !== maxPane);
  const main = mainPane(panes);
  const toolPanes = panes.filter((item) => item.params);
  // The tool open as a file or artefact, so the file tree can highlight it.
  const [focusedId, setFocusedId] = useState<string>();
  const focusedParams = main?.params ?? toolPanes.find((item) => item.id === focusedId)?.params;
  // The viewer's open file is its active tab.
  const activeFile =
    focusedParams?.kind === "artefact"
      ? focusedParams.active
      : (focusedParams as { path?: string } | undefined)?.path;
  const openWindows: OpenWindow[] = toolPanes.map((item) => ({
    id: item.id,
    kind: (item.params as WindowParams).kind,
  }));
  const artefactPane = panes.find((item) => item.params?.kind === "artefact");
  // A central artefact is the artefact filling the window over the Channel.
  const shownAt: Placement | undefined = artefactPane
    ? artefactPane === maxPane
      ? "central"
      : "sidebar"
    : undefined;

  // Closing the terminal pane ends its shell; hiding it would keep it running.
  const closedPanes = useRef(panes);
  useEffect(() => {
    for (const old of closedPanes.current)
      if (old.params?.kind === "terminal" && !panes.some((item) => item.id === old.id))
        void closeTerminal(core);
    closedPanes.current = panes;
  }, [panes, core]);

  // A saved layout can still name a shell or a run log. Close those, and close experimental tools while that pref is off.
  useEffect(() => {
    const next = panes.reduce(
      (acc, item) =>
        item.params &&
        (isHiddenKind(item.params.kind) || (!experimental && isExperimentalKind(item.params.kind)))
          ? closePane(acc, item.id)
          : acc,
      panes,
    );
    if (next !== panes) changePanes(next);
  }, [experimental, panes, changePanes]);

  function changePrefs(patch: Partial<Prefs>) {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    savePrefs(next);
  }

  function dismissGuide() {
    setGuideOpen(false);
    if (!prefs.guideSeen) changePrefs({ guideSeen: true });
  }

  // Cmd/Ctrl+J toggles the terminal, Cmd/Ctrl+B the sidebar, Cmd/Ctrl+Alt+B the right pane,
  // Cmd/Ctrl+Shift+0 restores the default layout, Cmd/Ctrl+Shift+H returns to the project list.
  // Capture, so a focused editor cannot swallow them.
  const projectsShortcut = shortcutText("mod+shift+H");
  const keys = useRef({
    toggleSidebar: () => {},
    toggleWorkspace: () => {},
    toggleWindow: (_params: WindowParams) => {},
    resetLayout: () => {},
    goProjects: onHome,
  });
  keys.current.goProjects = onHome;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat) return;
      const mod = event.metaKey || event.ctrlKey;
      // Alt changes `key` on macOS, so the right-pane shortcut is matched by code.
      if (mod && event.altKey && !event.shiftKey && event.code === "KeyB") {
        event.preventDefault();
        keys.current.toggleWorkspace();
        return;
      }
      if (!mod || event.altKey) return;
      const key = event.key.toLowerCase();
      if (event.shiftKey) {
        // Shift changes `key` for digits, so this one is matched by code.
        if (event.code === "Digit0") {
          event.preventDefault();
          keys.current.resetLayout();
        } else if (key === "h" && keys.current.goProjects) {
          event.preventDefault();
          keys.current.goProjects();
        }
        return;
      }
      if (key === "j") {
        event.preventDefault();
        keys.current.toggleWindow({ kind: "terminal" });
      } else if (key === "b") {
        event.preventDefault();
        keys.current.toggleSidebar();
      }
    };
    window.addEventListener("keydown", onKey, true);
    // The desktop app's View > Layout menu runs the same actions.
    const offLayout = window.lilac?.onLayout?.((action) => {
      if (action === "reset") keys.current.resetLayout();
      else if (action === "toggleSidebar") keys.current.toggleSidebar();
      else keys.current.toggleWorkspace();
    });
    return () => {
      window.removeEventListener("keydown", onKey, true);
      offLayout?.();
    };
  }, []);

  // Dev screenshot data. `loadPreview` is null in production, so the fixture chunk is not emitted.
  useEffect(() => {
    if (!loadPreview || !previewChannel) return;
    let cancelled = false;
    void loadPreview().then((mod) => {
      if (cancelled) return;
      setPreview({
        roster: mod.PREVIEW_ROSTER,
        channel: !Number.isNaN(previewThreadCount)
          ? mod.previewThreads(previewThreadCount)
          : previewProposal
            ? {
                ...mod.PREVIEW_CHANNEL,
                messages: [...mod.PREVIEW_CHANNEL.messages, mod.PREVIEW_PROPOSAL_LINE],
              }
            : mod.PREVIEW_CHANNEL,
      });
      if (previewProposal) setAgentProposals(mod.PREVIEW_PROPOSALS);
      setTrace(mod.PREVIEW_TRACE);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // (Re)load the project whenever the core (re)connects.
  useEffect(() => {
    if (!core) return;
    let cancelled = false;
    // Drop the previous core's transcript before this connection's history arrives.
    setRoster([]);
    setChannel(EMPTY_CHANNEL);
    core.call("health").then(setHealth);
    core.call("agents/list").then(setAgents);
    core.call("agents/roster").then((list) => !cancelled && setRoster(list));
    core.call("channel/history").then((history) => {
      if (!cancelled) setChannel((state) => mergeHistory(state, history));
    });
    // Queue notices update in place. A message, including the hop-cap notice, is appended once.
    const onChannel = core.on("channel/event", (event) => {
      setChannel((state) => applyChannelEvent(state, event));
    });
    const loadSkills = () => core.call("skills/list").then(setSkills);
    loadSkills();
    // A streamed reply pushes one event per chunk; fold them into one state update per 80 ms.
    let pendingTrace: TraceEvent[] = [];
    let flushTrace: ReturnType<typeof setTimeout> | undefined;
    const onTrace = core.on("trace/event", (event) => {
      pendingTrace.push(event);
      flushTrace ??= setTimeout(() => {
        const batch = pendingTrace;
        pendingTrace = [];
        flushTrace = undefined;
        // Seqs only grow, so anything at or below the last one is already here.
        setTrace((events) => {
          const last = events.at(-1)?.seq ?? -1;
          const fresh = batch.filter((item) => item.seq > last);
          return fresh.length ? [...events, ...fresh] : events;
        });
      }, 80);
      // A session start relinks skills, so a skill added since is listed now.
      if (event.kind === "skills") loadSkills();
    });
    core.call("trace/list").then(setTrace);
    // The list is the base. Pushes that arrived first win, so a live update is not overwritten by a stale list.
    const mergeNodes = (base: AgentNode[], updates: AgentNode[]) => {
      const byId = new Map(base.map((node) => [node.id, node]));
      for (const node of updates) byId.set(node.id, node);
      return [...byId.values()];
    };
    core
      .call("agents/tree")
      .then((nodes) => !cancelled && setAgentNodes((current) => mergeNodes(nodes, current)));
    const onActivity = core.on("agents/activity", (nodes) =>
      setAgentNodes((current) => mergeNodes(current, nodes)),
    );
    core.call("review/list").then(setReviews);
    const onReviewUpdated = core.on("review/updated", ({ changed }) =>
      setReviews((current) => ({ ...current, ...changed })),
    );
    const loadFiles = () =>
      core.call("files/list").then((list) => {
        if (cancelled) return;
        setFiles(list.files);
        setSymlinks(list.symlinks);
      });
    loadFiles();
    // A new note on disk should show up in the tree.
    const onNotes = core.on("notes/changed", () => loadFiles());
    const loadQuestions = () => {
      core.call("questions/list").then((list) => !cancelled && setQuestions(list));
      core.call("graph/read").then((next) => !cancelled && setGraph(next));
    };
    loadQuestions();
    // A committed turn can change a question's status, so the list reloads with the view.
    const onQuestions = core.on("questions/updated", () => loadQuestions());
    // Runs outlive the window: ask the core for them on connect, then follow its pushes.
    const remember = (list: Run[]) => {
      const ended = list.filter(
        (run) => run.state !== "running" && runStates.current.get(run.id) === "running",
      );
      for (const run of list) runStates.current.set(run.id, run.state);
      return ended;
    };
    core.call("runs/list").then((list) => {
      if (cancelled) return;
      remember(list);
      setRuns(list);
    });
    const onRuns = core.on("runs/updated", (list) => {
      const ended = remember(list);
      setRuns(list);
      // Run notices point at the Runs window, which is hidden until Experimental is on.
      if (ended.length > 0 && experimentalRef.current)
        setNotices((current) => [
          ...current,
          ...ended.map((run) => `Run ${run.name}: ${stateText(run, Date.now())}`),
        ]);
    });
    const showTasks = (state: TasksState) => {
      setTasks(state.tasks);
      setProposals(state.proposals);
    };
    core.call("tasks/list").then((state) => !cancelled && showTasks(state));
    core.call("agents/proposals").then((list) => !cancelled && setAgentProposals(list));
    const onAgentProposals = core.on("agents/proposals/updated", setAgentProposals);
    const onTasks = core.on("tasks/updated", showTasks);
    // Cached papers feed citation hovers and the sources list.
    core.call("sources/list").then((list) => !cancelled && setSources(list));
    const onSources = core.on("sources/updated", setSources);
    return () => {
      cancelled = true;
      onSources();
      onTasks();
      onAgentProposals();
      onChannel();
      onTrace();
      clearTimeout(flushTrace);
      onActivity();
      onReviewUpdated();
      onNotes();
      onQuestions();
      onRuns();
    };
  }, [core]);

  // The editor resolved blocks. The core keeps the rest of the baseline for the next session.
  function resolveReview(path: string, unreviewed: string | undefined) {
    setReviews((current) => {
      const { [path]: _resolved, ...rest } = current;
      return unreviewed === undefined ? rest : { ...rest, [path]: unreviewed };
    });
    void core?.call("review/set", { path, before: unreviewed ?? null });
  }

  const projectName = project?.name ?? health?.project.split(/[/\\]/).findLast(Boolean) ?? "Project";
  // Folds replay the whole trace, so redo them only when it changes, not on every render.
  const turns = useMemo(() => turnsFrom(trace), [trace]);
  const activities = useMemo(() => foldActivity(trace), [trace]);
  const activityNow = useNow(activities.length > 0);
  const activityKey = activities.map((activity) => activity.agent).join("\0");
  // A finished turn closes the detail. A later turn does not reopen it on its own.
  useEffect(() => {
    if (activityAgent && !activityKey.split("\0").includes(activityAgent)) setActivityAgent(null);
  }, [activityAgent, activityKey]);
  const openActivity = activities.find((activity) => activity.agent === activityAgent);
  // The sidebar and the hub share this list. `agents/list` is the harness table, whose names are not roster names.
  const listed = preview?.roster ?? roster;
  const shownChannel = preview?.channel ?? channel;
  const allThreads = useMemo(() => foldThreads(shownChannel.messages), [shownChannel.messages]);
  const thread = threadId ? allThreads.find((item) => item.id === threadId) : undefined;
  // What a `#` in the composer offers: every thread, open ones first.
  const threadRefs = useMemo(() => {
    const { open, done } = threadList({
      threads: allThreads,
      members: listed,
      running: shownChannel.running,
    });
    return [...open, ...done];
  }, [allThreads, listed, shownChannel.running]);
  // Inside a thread the composer reaches only its participants, so `@` offers them and no `@` means all.
  const threadMembers = thread
    ? listed.filter((member) => thread.participants.includes(member.name))
    : listed;
  const rosterNames = listed.map((member) => member.name);
  const leadName = listed.find((member) => member.coordinator)?.name ?? rosterNames[0] ?? "";
  const selection = picked ?? defaultAddressees(listed);
  const focusedAgent = selection.anchor || selection.names[0] || "agent";
  const chooseAddressee = (gesture: AddresseeGesture) => {
    setPicked((current) =>
      selectAddressee(current ?? defaultAddressees(listed), gesture, rosterNames, leadName),
    );
    if (gesture.kind !== "mentions") setSelectionRev((rev) => rev + 1);
  };

  // Stop on a loop: the core cancels its turns and closes it. A thread that just closed makes this a no-op.
  const stopThread = (id: string) => void core?.call("channel/thread/stop", { id }).catch(() => undefined);
  const continueThread = (id: string) =>
    void core?.call("channel/thread/continue", { id }).catch(() => undefined);

  // The chat pointing at something (a note, run, question…) opens it in the workspace.
  function openReference(target: InspectTarget) {
    if (target.kind === "file") {
      openFile(target.path);
      // A file the user followed from chat: show where it lives, folders on the way open.
      setReveal({ path: target.path });
    } else if (target.kind === "thread") setThreadId(target.id);
    else if (target.kind === "run") openRun(target.id);
    else if (target.kind === "source") openWindow({ kind: "knowledge" });
    else if (target.kind === "question") openQuestion(target.id);
    else {
      const owner = graph?.questions.find(({ tasks }) =>
        tasks.some(({ findings }) => findings.some((finding) => finding.id === target.id)),
      );
      if (owner) openQuestion(owner.question.id, `finding:${target.id}`);
    }
  }

  function openRun(id: string) {
    openWindow({ kind: "runLog", id, title: runLabel(runs, id) });
  }

  function openQuestion(id: string, item?: string) {
    openWindow({ kind: "question", id, item, title: questionLabel(questions, id) });
  }

  // Sidebar opens General. The composer mark opens the permission control. The edit modal opens Accounts.
  function openSettings(section: SettingsSectionId = "general", focus?: "permission") {
    setSettingsSection(section);
    setSettingsFocus(focus);
    setSettingsOpen(true);
  }

  // Official CLI login in the terminal tab. The browser finishes it. The core never returns a token.
  async function startMcpSignIn(
    name: string,
    scope: "user" | "project",
    harness: "claude" | "codex" | "opencode",
  ) {
    if (!core) throw new Error("Core is offline");
    const { id } = await core.call("mcp/signin", { name, scope, harness });
    if (id) adoptTerminal(id);
    setSettingsOpen(false);
    openWindow({ kind: "terminal" });
  }

  async function startPlanLogin(harness: "claude" | "codex") {
    if (!core) throw new Error("Core is offline");
    await beginPlanLogin(core, harness, adoptTerminal, () => {
      setSettingsOpen(false);
      openWindow({ kind: "terminal" });
    });
    triggerLoginWatch(harness);
  }

  // A side column shows when the user left it open and it holds a pane.
  const sidebarWish = {
    open: layout.sidebarOpen && leftPanes.length > 0,
    width: sidebarWidth,
    reveal: layout.sidebarReveal,
  };
  const workspaceWish = {
    open: layout.workspaceOpen && rightPanes.length > 0,
    width: workspaceWidth,
    reveal: layout.workspaceReveal,
  };
  const fit = fitShell(layout.shellWidth, sidebarWish, workspaceWish);
  // Widening the window puts an overlay back in the row and forgets the temporary reveal.
  useEffect(() => {
    if (fit.sidebar.fits) layout.setSidebarReveal(false);
  }, [fit.sidebar.fits, layout.setSidebarReveal]);
  useEffect(() => {
    if (fit.workspace.fits) layout.setWorkspaceReveal(false);
  }, [fit.workspace.fits, layout.setWorkspaceReveal]);

  function onToggleSidebar() {
    const next = togglePane(sidebarWish, fit.sidebar.place);
    layout.setSidebarOpen(next.open);
    layout.setSidebarReveal(next.reveal);
  }
  function onToggleWorkspace() {
    const next = togglePane(workspaceWish, fit.workspace.place);
    layout.setWorkspaceOpen(next.open);
    layout.setWorkspaceReveal(next.reveal);
  }
  // A pane landed in a side column that is collapsed: open that column so the pane is seen.
  function revealArea(area: Area) {
    if (area === "main") return;
    const side = area === "left" ? "sidebar" : "workspace";
    const reopen = workspaceWishReopenForHeader(
      fit[side].place,
      side === "sidebar" ? sidebarWish : workspaceWish,
    );
    if (!reopen) return;
    if (side === "sidebar") {
      layout.setSidebarOpen(reopen.open);
      layout.setSidebarReveal(reopen.reveal);
    } else {
      layout.setWorkspaceOpen(reopen.open);
      layout.setWorkspaceReveal(reopen.reveal);
    }
  }
  // One door for every tool: open it (or restore it) where the layout puts it.
  function openWindow(params: WindowParams) {
    // Shortcuts and chat links share this door, so a hidden kind cannot be opened from any of them.
    if (isHiddenKind(params.kind)) return;
    if (!experimentalRef.current && isExperimentalKind(params.kind)) return;
    const id = windowId(params);
    const next = openPane(panesRef.current, id, params);
    changePanes(next);
    setFocusedId(id);
    revealArea(next.find((item) => item.id === id)?.area ?? "right");
  }
  // A header toggle: close the tool if it is open, otherwise open it.
  function toggleWindow(params: WindowParams) {
    const id = windowId(params);
    if (panesRef.current.some((item) => item.id === id)) changePanes(closePane(panesRef.current, id));
    else openWindow(params);
  }
  // From the window launcher: an open window shows (unfolded, focused) as it is; a closed one opens.
  function showWindow(params: WindowParams) {
    const id = windowId(params);
    const open = panesRef.current.find((item) => item.id === id);
    if (!open) return openWindow(params);
    if (open.minimized) changePanes(toggleMinimized(panesRef.current, id));
    setFocusedId(id);
    revealArea(open.area);
  }
  // Back to the default window setup for this project: columns, pane sizes, open and folded panes, no expand.
  function resetLayout() {
    layout.resetLayout();
    changePanes(EMPTY_PROJECT_PANES);
    setMaximized(undefined);
  }
  // A file as a tab of the viewer, or the list of artefacts when `path` is absent. A central viewer (asked for,
  // or the one already filling the window) fills the window over the Channel.
  function openArtefact(path?: string, requested?: Placement) {
    const viewer = panesRef.current.find((item) => item.id === "artefact")?.params as ViewerTabs | undefined;
    const params = path ? openViewerTab(viewer, path) : { kind: "artefact" as const, tabs: viewer?.tabs };
    const next = openPane(panesRef.current, "artefact", params);
    changePanes(next);
    setFocusedId("artefact");
    if (placementForOpen(shownAt, requested) === "central") setMaximized("artefact");
    else revealArea(next.find((item) => item.id === "artefact")?.area ?? "right");
  }
  // Close the artefact wherever it is.
  const closeArtefact = () => changePanes(closePane(panesRef.current, "artefact"));
  // HTML files and PDFs are tabs of the one viewer, from the tree, chat links and agents, unless asked for
  // a window of their own or they already have one. Everything else gets a window.
  function openFile(path: string, newWindow = false) {
    const inViewer = viewerKind(path) === "pdf" || path.toLowerCase().endsWith(".html");
    const ownWindow = windowId({ kind: "file", path });
    if (!inViewer || newWindow || panesRef.current.some((item) => item.id === ownWindow))
      openWindow({ kind: "file", path });
    else openArtefact(path);
  }
  // Closing the last tab closes the viewer.
  function closeTab(path: string) {
    const viewer = panesRef.current.find((item) => item.id === "artefact")?.params as ViewerTabs | undefined;
    const next = viewer && closeViewerTab(viewer, path);
    changePanes(
      next ? openPane(panesRef.current, "artefact", next) : closePane(panesRef.current, "artefact"),
    );
  }
  // An agent wrote a new artefact: open it for the user. Another artefact already open, or a draft being
  // typed, is not interrupted; a chat line says where the new one is instead.
  const knownArtefacts = useRef<string[] | undefined>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new artefact list is the trigger
  useEffect(() => {
    if (!artefacts) return;
    const fresh = newestNewArtefact(knownArtefacts.current, artefacts);
    knownArtefacts.current = artefacts.map((entry) => entry.path);
    if (!fresh) return;
    if (shownAt || isTyping(document.activeElement))
      setNotices((current) => [
        ...current,
        `New artefact "${fresh.title}": open it from the Artefacts window.`,
      ]);
    else openArtefact(fresh.path);
  }, [artefacts]);
  // A file opened from Finder shows in the center, whatever the sidebar holds.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new open request is the trigger
  useEffect(() => {
    if (opened) openArtefact(opened.path, "central");
  }, [opened?.seq]);
  keys.current.toggleWindow = toggleWindow;
  keys.current.resetLayout = resetLayout;
  keys.current.toggleSidebar = onToggleSidebar;
  keys.current.toggleWorkspace = onToggleWorkspace;

  // Harness catalog for the modal. A failed read leaves the picker empty until the next open.
  useEffect(() => {
    if (!core || !agentEditor) return;
    let live = true;
    void core
      .call("agents/catalog")
      .then((list) => {
        if (live) setAgentCatalog(list);
      })
      .catch(() => {
        if (live) setAgentCatalog([]);
      });
    return () => {
      live = false;
    };
  }, [core, agentEditor]);

  async function refreshRoster(next: RosterMember[]) {
    setRoster(next);
    if (!core) return;
    const history = await core.call("channel/history");
    setChannel((state) => mergeHistory(state, history));
    setTrace(await core.call("trace/list"));
  }

  // Create and edit both rewrite `lilac.toml`. A rename keeps the sidebar focused on that agent.
  async function saveAgent(draft: AgentDraft) {
    if (!core || !agentEditor) throw new Error("Core is offline");
    if (agentEditor.mode === "create") {
      await refreshRoster(
        agentEditor.proposal
          ? await core.call("agents/proposals/accept", { id: agentEditor.proposal, draft })
          : await core.call("agents/create", { next: draft }),
      );
    } else {
      const from = agentEditor.name;
      const next = await core.call("agents/edit", { name: from, next: draft });
      const to = draft.name.trim();
      setPicked(
        (current) =>
          current && {
            names: current.names.map((name) => (name === from ? to : name)),
            anchor: current.anchor === from ? to : current.anchor,
            implicit: current.implicit,
          },
      );
      await refreshRoster(next);
    }
    setAgentEditor(null);
  }

  async function answerProposal(id: string, answer: "create" | "edit" | "dismiss") {
    if (!core) throw new Error("Core is offline");
    if (answer === "edit") setAgentEditor({ mode: "create", proposal: id });
    else if (answer === "dismiss") await core.call("agents/proposals/dismiss", { id });
    else await refreshRoster(await core.call("agents/proposals/accept", { id }));
  }

  // Archive a worker. Focus falls back to the coordinator when that worker was selected.
  async function removeAgent(name: string) {
    if (!core) throw new Error("Core is offline");
    const next = await core.call("agents/remove", { name });
    setPicked((current) => (current?.names.includes(name) ? undefined : current));
    await refreshRoster(next);
    setAgentEditor(null);
  }

  const editedProposal =
    agentEditor?.mode === "create"
      ? agentProposals.find((item) => item.id === agentEditor.proposal)
      : undefined;

  const app: AppData = {
    core,
    project: projectName,
    experimental,
    // `agents/list` always appends the built-in echo stand-in. The picker hides that name.
    agents: visibleAgents(agents, experimental),
    // One list for the chat and the Agents window: the dev stand-in, or the live `agents/roster` result.
    roster: preview?.roster ?? roster,
    focusedAgent,
    addressees: selection.names,
    selectAddressees: chooseAddressee,
    turns,
    trace,
    channelMessages: (preview?.channel ?? channel).messages,
    agentNodes,
    runs,
    tasks,
    proposals,
    skills,
    agentProposals,
    answerProposal,
    graph,
    reviews: experimental ? reviews : {},
    resolveReview,
    talkTo: (agent) => chooseAddressee({ kind: "replace", name: agent }),
    openThread: setThreadId,
    openActivity: setActivityAgent,
    activities,
    artefacts: artefacts ?? [],
    rosterState,
    newAgent: () => setAgentEditor({ mode: "create" }),
    openWindow,
    openArtefact,
    closeArtefact,
    openFile,
    closeTab,
    openRun,
    openQuestion,
    openReference,
    resetLayout,
  };
  const sidebarShown = fit.sidebar.place !== "closed";
  const workspaceShown = fit.workspace.place !== "closed";
  const sidebarDragMax = paneDragMax(
    layout.shellWidth,
    fit.sidebar.place,
    fit.workspace.place === "inline" ? fit.workspace.width : 0,
    SIDEBAR_WIDTH,
  );
  const workspaceDragMax = paneDragMax(
    layout.shellWidth,
    fit.workspace.place,
    fit.sidebar.place === "inline" ? fit.sidebar.width : 0,
    WORKSPACE_WIDTH,
  );

  // What each pane shows. The frame around it (header, layout actions) is the same for all.
  const builtin: Record<keyof typeof BUILTIN_TITLES, ReactNode> = {
    roster: (
      <AgentsPane
        projectId={projectId}
        members={listed}
        query={query}
        onQuery={setQuery}
        focusedAgent={focusedAgent}
        addressees={selection.names}
        trace={trace}
        colors={Object.fromEntries(listed.map((member) => [member.name, member.color]))}
        onSelectAgent={(name, event) => chooseAddressee(addresseeGesture(event, name))}
        onEditAgent={(name) => setAgentEditor({ mode: "edit", name })}
        onPlanLogin={(harness) => void startPlanLogin(harness)}
        placedOn={placedOn(placement)}
        onEditAgents={() => openWindow({ kind: "agents" })}
        launcher={
          <WindowLauncher
            experimental={experimental}
            showAll={prefs.allWindows}
            open={openWindows}
            onShow={showWindow}
            onClose={(params) => changePanes(closePane(panesRef.current, windowId(params)))}
          />
        }
      />
    ),
    threads: (
      <ThreadsPane
        query={query}
        threads={allThreads}
        messages={shownChannel.messages}
        members={listed}
        running={shownChannel.running}
        active={threadId}
        onOpen={setThreadId}
        onStop={stopThread}
      />
    ),
    files: (
      <FilesPane
        project={projectName}
        projectId={projectId}
        query={query}
        files={files}
        artefacts={artefacts}
        symlinks={symlinks}
        activeFile={activeFile}
        reveal={reveal}
        listIgnored={listIgnored}
        onOpenFile={openFile}
        onOpenFileInNewWindow={(path) => openFile(path, true)}
      />
    ),
    artefacts: (
      <ArtefactsPane
        query={query}
        artefacts={artefacts ?? []}
        activeFile={activeFile}
        onOpenFile={openFile}
      />
    ),
    knowledge: (
      <KnowledgePane
        query={query}
        core={core}
        graphs={graphs}
        onOpenGraph={(name) => {
          showGraph(name);
          openWindow({ kind: "knowledge" });
        }}
        onGiveGraph={(name) => {
          giveGraph(name);
          openWindow({ kind: "knowledge" });
        }}
      />
    ),
    chat: (
      <ChatDrop attachFiles={attachFiles} forceOver={previewDrop}>
        {!core && coreError ? (
          <div className="core-banner" role="alert">
            <pre>{coreError}</pre>
            {onRestart ? (
              <button type="button" onClick={onRestart}>
                Restart core
              </button>
            ) : null}
          </div>
        ) : null}
        {thread ? (
          <ThreadHeader
            core={core}
            thread={thread}
            members={app.roster}
            onBack={() => setThreadId(undefined)}
            onStop={stopThread}
            onContinue={continueThread}
          />
        ) : null}
        <div className="chat-body">
          <ChatView
            key={thread?.id}
            core={core}
            members={app.roster}
            channel={shownChannel}
            thread={thread}
            trace={trace}
            notices={notices}
            runs={runs}
            graph={graph}
            onInspect={openReference}
            onLogin={startPlanLogin}
            showActionsDefault={prefs.showActionsDefault}
          />
        </div>
        {openActivity ? (
          <ActivityPanel
            activity={openActivity}
            color={listed.find((member) => member.name === openActivity.agent)?.color}
            now={activityNow}
            onClose={() => setActivityAgent(null)}
            onStop={() => {
              void core?.call("agents/interrupt", { agent: openActivity.agent });
            }}
          />
        ) : null}
        {thread?.status === "closed" ? (
          <p className="thread-closed-bar">This thread is closed. Go back to the channel to continue.</p>
        ) : (
          <Composer
            key={thread?.id}
            core={core}
            members={threadMembers}
            thread={thread}
            threads={threadRefs}
            tasks={tasks.filter((task) => !task.completedAt)}
            attachFiles={attachFiles}
            demoChips={previewChips}
            demoQuote={previewQuote}
            addressees={selection.names}
            selectionRev={selectionRev}
            onAddressee={chooseAddressee}
            onOpenAccess={() => openSettings("general", "permission")}
            onAgentsAdded={(names) => {
              setAgents(names);
              void core?.call("agents/roster").then(setRoster);
            }}
          />
        )}
      </ChatDrop>
    ),
  };
  const contentOf = (item: PaneState): ReactNode =>
    item.params ? (
      <WindowView params={item.params} placement={item === maxPane ? "central" : "sidebar"} />
    ) : (
      builtin[item.id as keyof typeof BUILTIN_TITLES]
    );

  // One pane in its frame. `first` is the top pane of its area, the one under the OS window controls.
  // The left toggle lives on the left column's first header (the main header while it is collapsed). The
  // main window owns the right toggle, so a header never needs a bar of its own above it.
  function frame(item: PaneState, first: boolean) {
    const { id, area } = item;
    const { host, slot } = elementsOf(id);
    const sideToggle = (side: "left" | "right") =>
      side === "left" ? (
        <PaneToggle side="left" open={sidebarShown} onToggle={onToggleSidebar} />
      ) : (
        <PaneToggle side="right" open={workspaceShown} onToggle={onToggleWorkspace} />
      );
    // A sized stack splits by weight; a pane new to it takes the average share.
    const sizes = area === "main" ? [] : panesIn(panes, area).flatMap((pane) => pane.size ?? []);
    const grow = sizes.length ? (item.size ?? sizes.reduce((a, b) => a + b) / sizes.length) : undefined;
    return (
      <PaneFrame
        key={id}
        pane={item}
        layout={panes}
        onLayout={changePanes}
        grow={grow}
        maximized={item === maxPane}
        onMaximize={() => setMaximized(item === maxPane ? undefined : id)}
        onReset={resetLayout}
        host={host}
        slot={slot}
        leading={
          area === "main" && !sidebarShown ? (
            sideToggle("left")
          ) : id === "roster" && onHome ? (
            <ProjectsButton onProjects={onHome} shortcut={projectsShortcut} />
          ) : undefined
        }
        extra={
          id === "chat" ? (
            <>
              {previewChannel ? <span className="channel-preview">preview</span> : null}
              {health?.demo && experimental ? (
                <span className="demo-badge">demo · echo agents, canned data</span>
              ) : null}
              <span
                className="pane-status"
                title={health ? `pid ${health.pid} · ${health.project}` : undefined}
              >
                {core && health
                  ? "core connected"
                  : project && !coreError
                    ? "starting core…"
                    : "core offline · reconnecting…"}
              </span>
            </>
          ) : item.params?.kind === "terminal" ? (
            <span className="pane-terminal-cwd" title={projectName}>
              {middleEllipsis(projectName, 40)}
            </span>
          ) : undefined
        }
        trailing={
          area === "main" ? sideToggle("right") : first && area === "left" ? sideToggle("left") : undefined
        }
        clearTrafficLights={
          item === maxPane || (area === "left" ? first : area === "main" && fit.sidebar.place !== "inline")
        }
        clearWindowButtons={
          item === maxPane || (area === "right" ? first : area === "main" && !workspaceShown)
        }
        foldable={isSidebarSection(id)}
      />
    );
  }

  // A side area's panes, with a drag handle on each boundary between two open ones.
  function stack(area: Area, items: PaneState[]) {
    return items.flatMap((item, index) => {
      const above = items[index - 1];
      const handle =
        above && !above.minimized && !item.minimized ? (
          <PaneGutter
            key={`gutter:${item.id}`}
            axis="y"
            begin={(gutter) => {
              // Every open pane in the column, as tall as it is now; the drag moves the boundary above `item`.
              const heights = [...(gutter.parentElement?.children ?? [])]
                .filter((el) => el.matches("section.pane:not(.is-minimized)"))
                .map((el) => ({
                  id: (el as HTMLElement).dataset.pane ?? "",
                  height: el.getBoundingClientRect().height,
                }));
              return (delta) => changePanes(resizeStack(panesRef.current, heights, above.id, delta));
            }}
            onReset={() => changePanes(resetStack(panesRef.current, area))}
          />
        ) : null;
      return [handle, frame(item, index === 0)];
    });
  }

  return (
    <PlanLoginProvider core={core}>
      <PlanLoginBridge />
      <AppContext value={app}>
        {/* Every pane's content lives in its own host element, so moving a pane never remounts it. */}
        {panes.map((item) =>
          createPortal(
            <PaneSlot value={elementsOf(item.id).slot}>{contentOf(item)}</PaneSlot>,
            elementsOf(item.id).host,
            item.id,
          ),
        )}
        <div className="app">
          <div
            ref={layout.shellRef}
            className="shell"
            style={
              {
                "--sidebar-width": `${fit.sidebar.place === "inline" ? fit.sidebar.width : 0}px`,
                "--sidebar-gutter": fit.sidebar.place === "inline" ? `${GUTTER}px` : "0px",
                "--workspace-width": `${fit.workspace.place === "inline" ? fit.workspace.width : 0}px`,
                "--workspace-gutter": fit.workspace.place === "inline" ? `${GUTTER}px` : "0px",
              } as CSSProperties
            }
          >
            <div
              className={
                fit.sidebar.place === "overlay"
                  ? "sidebar-slot is-overlay"
                  : fit.sidebar.place === "closed"
                    ? "sidebar-slot is-closed"
                    : "sidebar-slot"
              }
              style={fit.sidebar.place === "overlay" ? { width: fit.sidebar.width } : undefined}
              inert={sidebarShown ? undefined : true}
            >
              <div className="sidebar">
                {stack("left", leftPanes)}
                <button type="button" className="sidebar-settings" onClick={() => openSettings()}>
                  <Icon name="settings" />
                  Settings
                </button>
              </div>
              {fit.sidebar.place === "overlay" ? (
                <PaneGutter
                  className="gutter-edge"
                  begin={dragWidth(
                    fit.sidebar.width,
                    1,
                    SIDEBAR_WIDTH.min,
                    sidebarDragMax,
                    layout.resizeSidebar,
                  )}
                  onReset={() => layout.resizeSidebar(SIDEBAR_WIDTH.initial)}
                />
              ) : null}
            </div>
            <PaneGutter
              begin={dragWidth(
                fit.sidebar.place === "inline" ? fit.sidebar.width : sidebarWidth,
                1,
                SIDEBAR_WIDTH.min,
                sidebarDragMax,
                layout.resizeSidebar,
              )}
              onReset={() => layout.resizeSidebar(SIDEBAR_WIDTH.initial)}
              active={fit.sidebar.place === "inline"}
              className={fit.sidebar.place === "inline" ? undefined : "is-off"}
            />
            <div className="main-slot">{main && main !== maxPane ? frame(main, true) : null}</div>
            <PaneGutter
              begin={dragWidth(
                fit.workspace.place === "inline" ? fit.workspace.width : workspaceWidth,
                -1,
                WORKSPACE_WIDTH.min,
                workspaceDragMax,
                layout.resizeWorkspace,
              )}
              onReset={() => layout.resizeWorkspace(WORKSPACE_WIDTH.initial)}
              active={fit.workspace.place === "inline"}
              className={fit.workspace.place === "inline" ? undefined : "is-off"}
            />
            <div
              className={
                fit.workspace.place === "overlay"
                  ? "workspace is-overlay"
                  : fit.workspace.place === "closed"
                    ? "workspace is-closed"
                    : "workspace"
              }
              style={fit.workspace.place === "overlay" ? { width: fit.workspace.width } : undefined}
              inert={workspaceShown ? undefined : true}
            >
              {fit.workspace.place === "overlay" ? (
                <PaneGutter
                  className="gutter-edge gutter-edge-left"
                  begin={dragWidth(
                    fit.workspace.width,
                    -1,
                    WORKSPACE_WIDTH.min,
                    workspaceDragMax,
                    layout.resizeWorkspace,
                  )}
                  onReset={() => layout.resizeWorkspace(WORKSPACE_WIDTH.initial)}
                />
              ) : null}
              {stack("right", rightPanes)}
            </div>
            {maxPane ? <div className="maximized-slot">{frame(maxPane, true)}</div> : null}
            {fit.sidebar.place === "overlay" || fit.workspace.place === "overlay" ? (
              <button
                type="button"
                className="pane-scrim"
                aria-label="Close pane"
                onClick={() => {
                  if (fit.sidebar.place === "overlay") layout.setSidebarReveal(false);
                  if (fit.workspace.place === "overlay") layout.setWorkspaceReveal(false);
                }}
              />
            ) : null}
          </div>
          {agentEditor ? (
            <EditAgent
              core={core}
              mode={agentEditor.mode}
              member={
                agentEditor.mode === "edit"
                  ? listed.find((item) => item.name === agentEditor.name)
                  : editedProposal && proposalMember(editedProposal)
              }
              members={listed}
              catalog={agentCatalog}
              onClose={() => setAgentEditor(null)}
              onLogin={(harness) => void startPlanLogin(harness)}
              onManageAccounts={() => openSettings("accounts")}
              onSetKey={async (provider, key) => {
                if (!core) throw new Error("Core is offline");
                await core.call("keys/set", { provider, key });
                setAgentCatalog(await core.call("agents/catalog"));
              }}
              onSave={(draft) => saveAgent(draft)}
              onRemove={agentEditor.mode === "edit" ? () => removeAgent(agentEditor.name) : undefined}
            />
          ) : null}
          {settingsOpen ? (
            <SettingsWindow
              core={core}
              prefs={prefs}
              section={settingsSection}
              focus={settingsFocus}
              onPrefs={changePrefs}
              onShowGuide={() => {
                setSettingsOpen(false);
                setGuideOpen(true);
              }}
              onClose={() => setSettingsOpen(false)}
              onLogin={startPlanLogin}
              onSignIn={startMcpSignIn}
              onResetLayout={() => {
                setSettingsOpen(false);
                resetLayout();
              }}
            />
          ) : null}
          {guideOpen ? <Guide onDismiss={dismissGuide} core={core} /> : null}
        </div>
      </AppContext>
    </PlanLoginProvider>
  );
}
