import { activityLine, foldActivity } from "@lilac/core/activity";
import type { ChannelThread } from "@lilac/core/channel-threads";
import type {
  ArtefactEntry,
  ChannelMessage,
  GraphSummary,
  IgnoredEntry,
  RosterMember,
  TraceEvent,
} from "@lilac/core/protocol";
import { graphLabel } from "@lilac/core/protocol";
import { type CSSProperties, type ReactNode, useMemo, useState } from "react";
import { ArtefactsList } from "../artefacts/ArtefactsList";
import { groupEntries, treeFiles } from "../artefacts/tree";
import type { Core } from "../core";
import { GraphActions, type GraphNotice } from "../graph/GraphActions";
import { agentAuthStatus, LoginIndicator, rosterPlanHarness, useAgentAuth } from "../plan-login";
import { themeColor } from "../theme-color";
import { ActivitySpinner, useNow } from "../workspace/activity-panel";
import { shortAgo } from "../workspace/chat";
import { AgentDots } from "../workspace/chat-rows";
import { FileTree, type Reveal } from "../workspace/FileTree";
import { type ThreadRow, threadList } from "../workspace/thread-list";
import { Icon } from "./Icon";
import { Tooltip } from "./Tooltip";

/**
 * The published app's way back to the marketing page at `/`.
 * It leads the Agents header, the same corner as Projects.
 */
export function LandingBack() {
  return (
    <a className="projects-home" href="/">
      <Icon name="chevronLeft" />
      Back
    </a>
  );
}

/** The way back to the project list. It leads the Agents header; a plain browser has no home screen, so no button. */
export function ProjectsButton({ onProjects, shortcut }: { onProjects: () => void; shortcut?: string }) {
  return (
    <Tooltip label="Projects" shortcut={shortcut}>
      <button
        type="button"
        className="projects-home"
        aria-label="Projects"
        aria-keyshortcuts="Control+Shift+H Meta+Shift+H"
        onClick={onProjects}
      >
        <Icon name="chevronLeft" />
        Projects
      </button>
    </Tooltip>
  );
}

/** Lowercased search text. One query filters both the Agents and the Files panes. */
const toNeedle = (query: string) => query.trim().toLowerCase();

/**
 * Body of the Agents pane: the window launcher, the search box, then the channel's agents (one shared conversation).
 * With a single agent, only the launcher.
 */
export function AgentsPane({
  projectId,
  members,
  query = "",
  onQuery,
  focusedAgent,
  addressees,
  trace,
  colors,
  onSelectAgent,
  onEditAgent,
  onEditAgents,
  onPlanLogin,
  launcher,
  placedOn,
}: {
  /** The "Open window" button, at the very top of the left sidebar. */
  launcher?: ReactNode;
  /** Keys the saved fold of the Agents section. */
  projectId?: string;
  /** The project roster, the same list the agent graph draws. */
  members: RosterMember[];
  query?: string;
  onQuery?: (query: string) => void;
  focusedAgent: string;
  /** Selected addressees. Absent, the focused name is the only highlight. */
  addressees?: string[];
  trace: TraceEvent[];
  /** Roster accent, used for the working spinner. */
  colors?: Record<string, string>;
  onSelectAgent: (agent: string, event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => void;
  onEditAgent?: (agent: string) => void;
  /** Opens the Agents window, where the roster is edited (save state, refresh, add an agent). */
  onEditAgents?: () => void;
  onPlanLogin?: (harness: "claude" | "codex") => void;
  /** Agents that run on another machine, by name, with that machine's name. */
  placedOn?: Record<string, string>;
}) {
  const { logins, keys } = useAgentAuth();
  const activities = useMemo(() => foldActivity(trace), [trace]);
  const now = useNow(activities.length > 0);
  const needle = toNeedle(query);
  const shownMembers = members.filter((member) => member.name.toLowerCase().includes(needle));
  // The Agents section folds; the choice is saved per project (read again when the project id arrives).
  // Without a project id (a preview) the fold lasts for this view only.
  const key = projectId ? `lilac.sidebar.agents.${projectId}` : undefined;
  const [fold, setFold] = useState<{ key?: string; open: boolean }>();
  const open =
    fold && fold.key === key ? fold.open : !key || globalThis.localStorage?.getItem(key) !== "closed";
  const toggle = () => {
    if (key) localStorage.setItem(key, open ? "closed" : "open");
    setFold({ key, open: !open });
  };

  const launcherRow = launcher ? <div className="sidebar-launcher-row">{launcher}</div> : null;
  // One agent needs no list to pick it from: the pane keeps only the window launcher.
  if (members.length === 1) return <div className="sidebar-pane">{launcherRow}</div>;

  return (
    <div className="sidebar-pane">
      {launcherRow}
      <div className="sidebar-search-row">
        <label className="sidebar-search">
          <Icon name="search" size={14} />
          <input
            value={query}
            placeholder="Search agents"
            aria-label="Search"
            spellCheck={false}
            onChange={(event) => onQuery?.(event.target.value)}
          />
        </label>
      </div>

      {/* Styled like the Files pane title: the chevron and title fold the list, one quiet button at the right opens the Agents window for editing. */}
      <div className="sidebar-section-head">
        <button type="button" className="section-toggle" aria-expanded={open} onClick={toggle}>
          <span className={open ? "section-chevron open" : "section-chevron"}>
            <Icon name="chevron" size={12} />
          </span>
          Agents
        </button>
        {onEditAgents ? (
          <Tooltip label="Edit agents" place="end">
            <button type="button" className="agents-edit" aria-label="Edit agents" onClick={onEditAgents}>
              <Icon name="edit" size={14} />
            </button>
          </Tooltip>
        ) : null}
      </div>

      {!open ? null : shownMembers.length === 0 ? (
        <p className="sidebar-empty">{needle ? "No matching agents" : "No agents yet"}</p>
      ) : (
        <ul>
          {shownMembers.map((member) => {
            const last = trace.findLast((event) => event.agent === member.name);
            const activity = activities.find((item) => item.agent === member.name);
            const line = activity ? activityLine(activity, now) : "";
            const planHarness = rosterPlanHarness(member.harness);
            const auth = planHarness
              ? agentAuthStatus(planHarness, logins, keys)
              : { kind: "none" as const, text: "" };
            const selected = addressees ? addressees.includes(member.name) : member.name === focusedAgent;
            return (
              <li
                key={member.name}
                className={["agent-line", selected ? "active" : ""].filter(Boolean).join(" ")}
                style={{ "--agent-color": themeColor(member.color) } as CSSProperties}
              >
                <button
                  type="button"
                  className="agent-row-hit"
                  aria-pressed={selected}
                  aria-label={`Select agent ${member.name}`}
                  onClick={(event) => onSelectAgent(member.name, event)}
                >
                  {activity ? (
                    <ActivitySpinner color={themeColor(colors?.[member.name] ?? member.color)} />
                  ) : (
                    <span className="status-dot" aria-hidden="true" />
                  )}
                  <span className="agent-row-label">
                    <span className="tree-name">{member.name}</span>
                    {member.coordinator ? <span className="lead-badge">lead</span> : null}
                    {placedOn?.[member.name] ? (
                      <span className="lead-badge place-badge" title={`Runs on ${placedOn[member.name]}`}>
                        {placedOn[member.name]}
                      </span>
                    ) : null}
                  </span>
                  <span className="agent-row-meta">
                    {line ? (
                      <span className="agent-now" title={line}>
                        {line}
                      </span>
                    ) : last ? (
                      <span className="agent-ago">{shortAgo(last.time, now)}</span>
                    ) : null}
                    {/* A plan login is the normal state, so it shows nothing. Only an API key (billed) or a missing login does. */}
                    {planHarness && logins && auth.kind !== "plan" ? (
                      <Tooltip
                        label={
                          auth.kind === "absent" && onPlanLogin ? `${auth.text}. Click to log in` : auth.text
                        }
                        place="end"
                      >
                        <span className="login-slot">
                          <LoginIndicator
                            tooltip
                            auth={auth}
                            onLogin={
                              auth.kind === "absent" && onPlanLogin
                                ? () => onPlanLogin(planHarness)
                                : undefined
                            }
                          />
                        </span>
                      </Tooltip>
                    ) : null}
                  </span>
                </button>
                {onEditAgent ? (
                  <Tooltip label="Configure agent" place="end">
                    <button
                      type="button"
                      className="agent-edit"
                      aria-label={`Configure agent ${member.name}`}
                      onClick={() => onEditAgent(member.name)}
                    >
                      <Icon name="settings" size={16} />
                    </button>
                  </Tooltip>
                ) : (
                  <span className="agent-edit-spacer" aria-hidden="true" />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Open threads shown before the rest fold under "N more". */
const THREADS_SHOWN = 4;

/**
 * Body of the Threads pane, under Agents, on the same search box. Open threads are one row each (status
 * mark, topic, agent dots, one quiet line). Done threads fold under one row, so a long history stays
 * out of the way. The pane title folds the section.
 */
export function ThreadsPane({
  query = "",
  threads,
  messages,
  members,
  running,
  active,
  onOpen,
  onStop,
}: {
  query?: string;
  threads: ChannelThread[];
  /** The transcript, to see which open threads end on an agent's word to you. */
  messages: ChannelMessage[];
  members: RosterMember[];
  /** Thread id → agents running a turn in it now. */
  running?: Record<string, string[]>;
  /** The thread open in the Channel pane, highlighted. */
  active?: string;
  onOpen: (id: string) => void;
  /** Stop a running loop: cancels its turns and closes it. */
  onStop: (id: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const now = useNow(Object.keys(running ?? {}).length > 0);
  const list = threadList({ threads, members, running, messages, query, now });
  // A search opens every fold, so a match is never hidden.
  const searching = toNeedle(query) !== "";
  const shownOpen = showAll || searching ? list.open : list.open.slice(0, THREADS_SHOWN);
  const doneShown = showDone || searching;
  const row = (thread: ThreadRow) => (
    <li key={thread.id} className={active === thread.id ? "thread-line active" : "thread-line"}>
      <button
        type="button"
        className="thread-row-hit"
        data-status={thread.status}
        aria-label={`Open thread ${thread.topic}`}
        title={
          thread.working.length > 0 ? `${thread.topic} · ${thread.working.join(", ")} working` : thread.topic
        }
        onClick={() => onOpen(thread.id)}
      >
        {thread.status === "active" ? (
          <ActivitySpinner />
        ) : (
          <span className="thread-mark" aria-hidden="true" />
        )}
        <span className="thread-row-topic">{thread.topic}</span>
        <span className="thread-row-meta">
          {thread.waiting ? <span className="thread-waiting" title="Waiting for you" /> : null}
          <AgentDots agents={thread.participants} />
          {thread.round ? (
            <span className="thread-round" title={`Round ${thread.round.replace("/", " of ")}`}>
              {thread.round}
            </span>
          ) : null}
          <span className="thread-row-time" title={thread.meta}>
            {thread.meta}
          </span>
        </span>
      </button>
      {thread.stoppable ? (
        <button
          type="button"
          className="thread-row-stop"
          aria-label={`Stop thread ${thread.topic}`}
          onClick={() => onStop(thread.id)}
        >
          Stop
        </button>
      ) : null}
    </li>
  );
  return (
    <div className="sidebar-pane">
      {threads.length === 0 ? (
        <p className="sidebar-empty">No threads yet. The lead starts one for a side task.</p>
      ) : list.open.length === 0 && list.done.length === 0 ? (
        <p className="sidebar-empty">No matching threads</p>
      ) : (
        <ul className="thread-list">
          {shownOpen.map(row)}
          {shownOpen.length < list.open.length ? (
            <li>
              <button type="button" className="thread-more" onClick={() => setShowAll(true)}>
                {list.open.length - shownOpen.length} more
              </button>
            </li>
          ) : null}
          {list.done.length > 0 ? (
            <li>
              <button
                type="button"
                className="thread-more"
                aria-expanded={doneShown}
                onClick={() => setShowDone((shown) => !shown)}
              >
                <span className={doneShown ? "section-chevron open" : "section-chevron"}>
                  <Icon name="chevron" size={12} />
                </span>
                Done · {list.done.length}
              </button>
            </li>
          ) : null}
          {doneShown ? list.done.map(row) : null}
        </ul>
      )}
    </div>
  );
}

/** Body of the Files pane: the artefacts group (Experimental), then the project's file tree. */
export function FilesPane({
  project,
  projectId,
  query = "",
  files,
  artefacts,
  symlinks = [],
  activeFile,
  reveal,
  listIgnored,
  onOpenFile,
  onOpenFileInNewWindow,
}: {
  project: string;
  /** Keys the file tree's saved expansion. */
  projectId?: string;
  query?: string;
  files: string[];
  /** The project's artefacts. They have their own section (ArtefactsPane), so their files leave the tree. */
  artefacts?: ArtefactEntry[];
  /** Symlink paths from the core. A path that is not in `files` is a directory symlink. */
  symlinks?: readonly string[];
  activeFile?: string;
  /** A file opened from elsewhere: its folders open in the tree. */
  reveal?: Reveal;
  /** Reads the files git ignores, for the tree's "show ignored files" switch. Absent: no switch. */
  listIgnored?: (dir?: string) => Promise<IgnoredEntry[]>;
  onOpenFile: (path: string) => void;
  /** Right-click "Open in new window" on a PDF: its own viewer pane instead of a tab. */
  onOpenFileInNewWindow?: (path: string) => void;
}) {
  const needle = toNeedle(query);
  const shownFiles = useMemo(
    () => (artefacts ? treeFiles(files) : files).filter((path) => path.toLowerCase().includes(needle)),
    [files, artefacts, needle],
  );

  return (
    <div className="sidebar-pane">
      <FileTree
        // In a plain browser the project id arrives after the first render; its saved state loads then.
        key={projectId}
        projectId={projectId}
        files={shownFiles}
        symlinks={symlinks}
        active={activeFile}
        reveal={reveal}
        query={needle}
        listIgnored={listIgnored}
        onOpen={onOpenFile}
        onOpenInNewWindow={onOpenFileInNewWindow}
      />
    </div>
  );
}

/** Body of the Artefacts pane: the project's artefacts, below Files. The pane title folds the section. */
export function ArtefactsPane({
  query = "",
  artefacts,
  activeFile,
  onOpenFile,
}: {
  query?: string;
  artefacts: ArtefactEntry[];
  activeFile?: string;
  onOpenFile: (path: string) => void;
}) {
  const needle = toNeedle(query);
  const shown = groupEntries(artefacts, needle);
  return (
    <div className="sidebar-pane">
      {shown.length > 0 ? (
        <ArtefactsList entries={shown} active={activeFile} onOpen={onOpenFile} />
      ) : (
        <p className="sidebar-empty">{needle ? "No matching artefacts" : "No artefacts yet"}</p>
      )}
    </div>
  );
}

/** Body of the Knowledge pane: the research graphs that can be added, below Artefacts. The pane title folds the section. */
export function KnowledgePane({
  query = "",
  core,
  graphs,
  onOpenGraph,
  onGiveGraph,
}: {
  query?: string;
  core?: Core;
  graphs: GraphSummary[];
  /** Opens the graph in the Knowledge window. */
  onOpenGraph: (name: string) => void;
  /** Opens the graph's hand-off view in the Knowledge window. */
  onGiveGraph: (name: string) => void;
}) {
  const [notice, setNotice] = useState<GraphNotice>();
  const needle = toNeedle(query);
  const shown = graphs.filter((graph) => graphLabel(graph.name).toLowerCase().includes(needle));
  return (
    <div className="sidebar-pane">
      {shown.length > 0 ? (
        <ul className="sidebar-artefacts" aria-label="Knowledge graphs">
          {shown.map((graph) => (
            <li key={graph.name} className="graph-row">
              <button type="button" className="artefact-line" onClick={() => onOpenGraph(graph.name)}>
                <span className="artefact-line-icon" aria-hidden="true">
                  <Icon name="knowledge" size={13} />
                </span>
                <span className="artefact-line-title">{graphLabel(graph.name)}</span>
                <span className="artefact-line-meta">
                  {graph.items} {graph.items === 1 ? "row" : "rows"}
                </span>
              </button>
              <GraphActions core={core} graph={graph} onGive={onGiveGraph} onNotice={setNotice} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="sidebar-empty">{needle ? "No matching graphs" : "No graph yet"}</p>
      )}
      {notice ? (
        <p className="sidebar-empty" role="status">
          {notice.text}
        </p>
      ) : null}
    </div>
  );
}
