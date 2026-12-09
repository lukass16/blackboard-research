import type { ChannelTopology } from "@lilac/core/protocol";
import { CENTRAL_TOPOLOGY } from "@lilac/core/topology";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { ArtefactView } from "../artefacts/ArtefactPanel";
import type { Placement } from "../artefacts/placement";
import { NoteEditor } from "../editor/NoteEditor";
import { GraphWindow } from "../graph/GraphWindow";
import { RosterBar } from "../roster/RosterBar";
import { RosterWindow } from "../roster/RosterWindow";
import { Empty } from "../shell/Empty";
import { DiffViewer } from "../viewers/DiffViewer";
import { FileViewer } from "../viewers/FileViewer";
import { ViewerTabsView } from "../viewers/ViewerTabs";
import { viewerKind } from "../viewers/viewer-kind";
import { AgentDetail } from "./AgentDetail";
import { useNow } from "./activity-panel";
import { addresseeGesture } from "./addressee-selection";
import { useApp } from "./app-context";
import { BriefView } from "./BriefView";
import { CostView } from "./CostView";
import { GraphView } from "./GraphView";
import { HubGraph } from "./HubGraph";
import {
  channelHub,
  FLOW_MS,
  type HubFlow,
  type HubMember,
  LINK_WORK_MS,
  messageFlow,
  recentLinks,
} from "./hub-graph";
import "../graph/graph.css";
import "../widgets/widgets.css";
import "./hub-graph.css";
import { RunsView, SourcesView } from "./ListViews";
import { MapView } from "./MapView";
import { ProjectView } from "./ProjectView";
import { QuestionView } from "./QuestionView";
import { ReportView } from "./ReportView";
import { RunLog } from "./RunLog";
import { TerminalView } from "./Terminal";
import { useNote } from "./use-note";
import type { WindowParams } from "./windows";

/** A tool pane's content area; its view fills it and scrolls inside it. */
export function WindowView({ params, placement }: { params: WindowParams; placement: Placement }) {
  return (
    <div className="window-body">
      <Body params={params} placement={placement} />
    </div>
  );
}

/** The registry's React half: each window kind → the existing view that fills it. */
function Body({ params, placement }: { params: WindowParams; placement: Placement }) {
  const app = useApp();
  const { core } = app;
  switch (params.kind) {
    case "file":
      // Notes edit in place; an artefact opened in a window of its own reads as one; the rest read-only.
      if (/\.html$/i.test(params.path))
        return <ArtefactView key={params.path} core={core} path={params.path} placement={placement} />;
      return viewerKind(params.path) === "note" ? (
        <NoteWindow key={params.path} path={params.path} />
      ) : (
        <FileViewer core={core} path={params.path} />
      );
    case "diff":
      return <DiffViewer core={core} path={params.path} />;
    case "terminal":
      return <TerminalView core={core} onOpenFile={app.openFile} />;
    case "project":
      return <ProjectView />;
    case "agents":
      return <AgentsView />;
    case "rosterWindow":
      return <RosterWindow />;
    case "knowledge":
      return <GraphWindow placement={placement} />;
    case "runs":
      return <RunsView core={core} runs={app.runs} onOpenRun={app.openRun} />;
    case "runLog":
      return <RunLog core={core} id={params.id} />;
    case "question":
      return (
        <QuestionView core={core} id={params.id} focus={params.item ? { item: params.item } : undefined} />
      );
    case "report":
      return <ReportView code={params.code} />;
    case "brief":
      return <BriefView code={params.code} />;
    case "cost":
      return <CostView code={params.code} />;
    case "research":
      return <GraphView core={core} name={app.project} onOpenQuestion={app.openQuestion} />;
    case "map":
      return <MapView core={core} />;
    case "sources":
      return <SourcesView />;
    case "artefact":
      return (
        <ViewerTabsView
          core={core}
          viewer={params}
          placement={placement}
          onSelect={(path) => app.openFile(path)}
          onShowList={() => app.openArtefact()}
          onClose={app.closeTab}
          onOpenArtefact={app.openArtefact}
          // The file moves out of the tabs into a window of its own.
          onOpenInNewWindow={(path) => {
            app.openFile(path, true);
            app.closeTab(path);
          }}
        />
      );
    case "empty":
      return null;
    case "missing":
      return <Empty icon="file" title={params.title} hint={params.hint} />;
  }
}

const NOTE_ZOOM_KEY = "lilac.noteZoom";
const NOTE_ZOOM = { min: 0.6, max: 2.4, step: 0.1 };
const clampZoom = (value: number) =>
  Math.round(Math.min(NOTE_ZOOM.max, Math.max(NOTE_ZOOM.min, value)) * 100) / 100;

/** One note: the editor, with its own load and autosave, a small save status, and zoom. */
function NoteWindow({ path }: { path: string }) {
  const { core, reviews, resolveReview } = useApp();
  const note = useNote(core, path);
  // Zoom scales the page, like a browser does. It is remembered across notes and launches.
  const [zoom, setZoom] = useState(() => clampZoom(Number(localStorage.getItem(NOTE_ZOOM_KEY)) || 1));
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => localStorage.setItem(NOTE_ZOOM_KEY, String(zoom)), [zoom]);
  // Ctrl or Cmd with the wheel zooms; a trackpad pinch arrives the same way. Native, because React's
  // wheel listener is passive and could not stop the page from zooming as a whole.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the frame only exists once the note has loaded
  useEffect(() => {
    const box = frame.current;
    if (!box) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      setZoom((current) => clampZoom(current * Math.exp(-event.deltaY / 200)));
    };
    box.addEventListener("wheel", onWheel, { passive: false });
    return () => box.removeEventListener("wheel", onWheel);
  }, [note.loaded]);
  if (!note.loaded) return null;
  if ("error" in note.loaded)
    return <Empty icon="file" title="Can't open this note" hint={note.loaded.error} />;
  return (
    <div
      className="note-window"
      data-quote-source={path}
      ref={frame}
      style={{ "--note-zoom": zoom } as CSSProperties}
    >
      <div className="note-zoom">
        <button type="button" aria-label="Zoom out" onClick={() => setZoom(clampZoom(zoom - NOTE_ZOOM.step))}>
          −
        </button>
        <button type="button" aria-label="Reset zoom" onClick={() => setZoom(1)}>
          {Math.round(zoom * 100)}%
        </button>
        <button type="button" aria-label="Zoom in" onClick={() => setZoom(clampZoom(zoom + NOTE_ZOOM.step))}>
          +
        </button>
      </div>
      <NoteEditor
        markdown={note.loaded.markdown}
        onChange={note.edit}
        reviewBefore={reviews[path]}
        onReview={(unreviewed) => resolveReview(path, unreviewed)}
      />
      <span className="note-status">{note.status}</span>
    </div>
  );
}

/** The channel: coordinator in the center, workers around it, subagents tucked under their parent. */
function AgentsView() {
  const {
    core,
    roster,
    agentNodes,
    channelMessages,
    skills,
    experimental,
    addressees,
    selectAddressees,
    activities,
    openActivity,
  } = useApp();
  const [selected, setSelected] = useState<string>();
  const [flows, setFlows] = useState<HubFlow[]>([]);
  const [topology, setTopology] = useState<ChannelTopology>(CENTRAL_TOPOLOGY);
  const membersRef = useRef<HubMember[]>([]);

  // The tree only says who is working and which subagents exist. Names and colors are the shared roster.
  // A pending approval is working too. The sidebar keeps the words. The graph only pulses the disc.
  const hub = channelHub(roster, agentNodes);
  const working = new Set(activities.map((activity) => activity.agent));
  const members = hub.members.map((member) =>
    working.has(member.name) ? { ...member, active: true } : member,
  );
  const { subagents } = hub;
  membersRef.current = members;
  // Re-render each second while a conversation could be live, so its beads stop when it ends.
  const lastMessageAt = channelMessages.at(-1)?.time ?? 0;
  useNow(members.some((member) => member.active) || Date.now() - lastMessageAt < LINK_WORK_MS);

  useEffect(() => {
    if (!core) return;
    let live = true;
    // The file is the source of truth. A failed read stays on the star.
    core.call("channel/topology").then(
      (next) => {
        if (live) setTopology(next);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [core]);

  useEffect(() => {
    if (!core) return;
    const timers: number[] = [];
    const off = core.on("channel/event", (event) => {
      if (event.kind !== "message") return;
      const flow = messageFlow(event.message, membersRef.current);
      if (!flow) return;
      setFlows((current) => [...current.filter((item) => item.id !== flow.id), flow].slice(-8));
      timers.push(
        window.setTimeout(() => {
          setFlows((current) => current.filter((item) => item.id !== flow.id));
        }, FLOW_MS),
      );
    });
    return () => {
      off();
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [core]);

  if (members.length === 0)
    return (
      <div className="agents-view agents-empty">
        <RosterBar />
        <Empty icon="agents" title="No agents yet" hint="Agents from lilac.toml show up here." />
      </div>
    );
  const selectedNode = agentNodes.find((node) => node.id === selected);
  return (
    <div className="agents-view">
      <div className="agents-tree">
        <RosterBar />
        <HubGraph
          members={members}
          subagents={subagents}
          addressees={addressees}
          flows={flows}
          topology={topology}
          onTopology={(next) => {
            setTopology(next);
            if (!core) return;
            // The server normalizes names. Keep its copy if the write lands.
            void core.call("channel/topology/set", next).then(setTopology, () => {
              void core.call("channel/topology").then(setTopology, () => {});
            });
          }}
          links={recentLinks(channelMessages, members, Date.now())}
          onSelectMember={(name, event) => selectAddressees(addresseeGesture(event, name))}
          onOpenActivity={(name) => {
            if (activities.some((activity) => activity.agent === name)) openActivity(name);
          }}
          onSelectSubagent={(id) => setSelected(id === selected ? undefined : id)}
        />
        {experimental && skills.length > 0 ? (
          <details className="skills">
            <summary>Skills ({skills.length})</summary>
            <ul className="skill-list">
              {skills.map((skill) => (
                <li key={`${skill.scope}/${skill.name}`} title={skill.error ?? skill.description}>
                  <span className="skill-scope">{skill.scope}</span>
                  <span className="skill-name">{skill.name}</span>
                  <span className="skill-about">
                    {skill.error ? `invalid: ${skill.error}` : skill.description}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
      {selectedNode ? <AgentDetail node={selectedNode} onClose={() => setSelected(undefined)} /> : null}
    </div>
  );
}
