import { layoutNetwork, layoutTimeline } from "@lilac/core/graph";
import { type GraphFile, type GraphPatch, graphLabel, type RosterMember } from "@lilac/core/protocol";
import { type PointerEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { ArtefactPanel } from "../artefacts/ArtefactPanel";
import { readAiPassages } from "../artefacts/ai-passages";
import type { Placement } from "../artefacts/placement";
import type { Core } from "../core";
import { Empty } from "../shell/Empty";
import { Icon, type IconName } from "../shell/Icon";
import { PaneGutter } from "../shell/PaneGutter";
import { Popover } from "../shell/Popover";
import { FileViewer } from "../viewers/FileViewer";
import { useApp } from "../workspace/app-context";
import { type ViewBox, viewBoxAttr, wheelZoomFactor, zoomViewBoxAt } from "../workspace/hub-graph-viewport";
import { PANE_MIN_HEIGHT } from "../workspace/panes";
import { GiveGraph } from "./GraphActions";
import { GraphAgents, useAssignedGraphs } from "./GraphAssign";
import { addedSummary, FileDrop, GiveToAgent } from "./GraphFiles";
import { GraphGallery } from "./GraphGallery";
import { GraphPicker } from "./GraphPicker";
import { LINK_LABEL, LINK_ORDER, TimelineDrawing } from "./Timeline";
import {
  FOCUS_ROWS,
  GIVE_GRAPH,
  type GraphState,
  OPEN_GRAPH,
  PICKED_GRAPH,
  readFocus,
  useGraph,
} from "./use-graph";

/** The same graph on the site's dashboard, in the default browser. Needs a sign-in there, not here. */
export async function openOnSite(core: Core | undefined, name: string | undefined) {
  if (!core || !name) return;
  const { url } = await core.call("graphs/site", { name });
  window.open(url, "_blank", "noopener");
}

export type GraphViewKind = "graph" | "timeline" | "table";
const GRAPH_VIEWS: { id: GraphViewKind; label: string; icon: IconName }[] = [
  { id: "graph", label: "Graph", icon: "viewGraph" },
  { id: "timeline", label: "Timeline", icon: "viewTimeline" },
  { id: "table", label: "Table", icon: "viewTable" },
];

/**
 * The Knowledge window: a gallery of the project's reading graphs, then one graph as a graph, a timeline or a
 * table with a strip for the row you pick. Opening a graph from outside (the project's list) skips the gallery.
 */
export function GraphWindow({ placement }: { placement: Placement }) {
  const { core, project, roster, tasks } = useApp();
  const state = useGraph(core);
  const { assigned, toggle } = useAssignedGraphs(core, roster);
  const [viewing, setViewing] = useState(() => sessionStorage.getItem(OPEN_GRAPH) !== null);
  // Rows a chat card pointed at: only they are drawn in full until the user shows all.
  const [focus, setFocus] = useState(readFocus);
  // A graph handed out from a sidebar row's menu: its hand-off view shows until Back.
  const [giving, setGiving] = useState(() => sessionStorage.getItem(GIVE_GRAPH) ?? undefined);
  useEffect(() => {
    sessionStorage.removeItem(GIVE_GRAPH);
    const give = (event: Event) => setGiving((event as CustomEvent<string>).detail);
    window.addEventListener(GIVE_GRAPH, give);
    return () => window.removeEventListener(GIVE_GRAPH, give);
  }, []);
  useEffect(() => {
    sessionStorage.removeItem(OPEN_GRAPH);
    sessionStorage.removeItem(FOCUS_ROWS);
    const open = () => {
      setViewing(true);
      setFocus(readFocus());
      sessionStorage.removeItem(FOCUS_ROWS);
    };
    window.addEventListener(PICKED_GRAPH, open);
    return () => window.removeEventListener(PICKED_GRAPH, open);
  }, []);

  if (giving) return <GiveGraph core={core} name={giving} onBack={() => setGiving(undefined)} />;
  if (!viewing)
    return state.graphs ? (
      <GraphGallery
        graphs={state.graphs}
        core={core}
        roster={roster}
        tasks={tasks}
        onOpen={(name) => {
          state.pick(name);
          setViewing(true);
        }}
      />
    ) : null;
  // Who gets this graph, right where it is read. Same setting as the Edit agent field.
  const agents = state.name ? (
    <GraphAgents roster={roster} graph={state.name} assigned={assigned} onToggle={toggle} />
  ) : undefined;
  return (
    <GraphPanel
      {...state}
      core={core}
      placement={placement}
      project={project}
      agents={agents}
      holdersOf={(graph) => roster.filter((member) => assigned[member.name]?.includes(graph))}
      focus={focus}
      onClearFocus={() => setFocus([])}
      onGallery={() => setViewing(false)}
    />
  );
}

export function GraphPanel({
  graphs,
  name,
  pick,
  graph,
  error,
  update,
  move,
  detach,
  openPdf,
  openOriginal,
  addFiles,
  handoff,
  makeToken,
  core,
  placement = "sidebar",
  project,
  agents,
  holdersOf,
  focus = [],
  onClearFocus,
  onGallery,
}: GraphState & {
  core?: Core;
  placement?: Placement;
  project?: string;
  agents?: ReactNode;
  holdersOf?: (graph: string) => readonly RosterMember[];
  focus?: string[];
  onClearFocus?: () => void;
  onGallery?: () => void;
}) {
  const [selected, setSelected] = useState<string>();
  // What is open in place of the timeline: a row's artefact, or its PDF (a project path once downloaded).
  const [reading, setReading] = useState<{ id: string; pdf?: string }>();
  // The picked row's delete is awaiting its confirm click, and its PDF is downloading or failed to.
  const [confirming, setConfirming] = useState(false);
  const [pdf, setPdf] = useState<{ id: string; problem?: string }>();
  // What the last drop did, said once in the bar. And the hand-off view, while it is open.
  const [notice, setNotice] = useState<{ text: string; bad?: boolean }>();
  const [sharing, setSharing] = useState<{ text: string; site: string }>();
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!notice || notice.text.endsWith("…")) return;
    const timer = setTimeout(() => setNotice(undefined), 8000);
    return () => clearTimeout(timer);
  }, [notice]);
  const dropFiles = (files: File[]) => {
    setNotice({ text: "Adding…" });
    addFiles(files).then(
      (added) => setNotice({ text: addedSummary(added), bad: added.failed.length > 0 }),
      (reason: Error) => setNotice({ text: reason.message, bad: true }),
    );
  };
  // Another row's confirm is a new question.
  // biome-ignore lint/correctness/useExhaustiveDependencies: it runs when the picked row changes
  useEffect(() => setConfirming(false), [selected]);
  // Tags that filter the picture. None chosen shows every row.
  const [filter, setFilter] = useState<string[]>([]);
  // The picture last chosen in this project. The graph is the default: it reads best in a small window.
  const viewKey = `lilac.graphView.${project ?? ""}`;
  const [view, setView] = useState<GraphViewKind>(
    () => GRAPH_VIEWS.find(({ id }) => id === globalThis.localStorage?.getItem(viewKey))?.id ?? "graph",
  );
  // The detail strip's dragged height, saved per project. Absent: it sizes to its content (up to 46%).
  const detailKey = `lilac.knowledge.detail.${project ?? ""}`;
  const [detailHeight, setDetailHeight] = useState(
    () => Number(globalThis.localStorage?.getItem(detailKey)) || undefined,
  );
  useEffect(() => {
    if (detailHeight) localStorage.setItem(detailKey, String(detailHeight));
    else localStorage.removeItem(detailKey);
  }, [detailKey, detailHeight]);

  if (!graphs) return null;
  if (graphs.length === 0)
    return (
      <Empty
        icon="knowledge"
        title="No graph yet"
        hint="Run `lilac graph init reading` in the terminal, then add links with `lilac graph add`."
      />
    );
  if (!graph) return error ? <Empty icon="knowledge" title="Can't open this graph" hint={error} /> : null;

  // The artefact is the clone's own file, opened and annotated by the same viewer as a project artefact.
  const opened = graph.items.find((row) => row.id === reading?.id);
  if (reading && opened && (reading.pdf || opened.artefact))
    return (
      <div className="timeline-window">
        <div className="timeline-bar">
          <button type="button" className="timeline-button" onClick={() => setReading(undefined)}>
            Back
          </button>
          <span className="timeline-reading">{opened.title}</span>
        </div>
        <div className="timeline-reader">
          {reading.pdf ? (
            // The PDF is a project file under the clone's cache, shown by the same viewer as any PDF.
            <FileViewer core={core} path={reading.pdf} />
          ) : (
            <ArtefactPanel
              path={`.lilac/graphs/${name}/${opened.artefact}`}
              placement={placement}
              aiPassages={readAiPassages(opened.meta)}
            />
          )}
        </div>
      </div>
    );

  if (sharing)
    return (
      <GiveToAgent
        text={sharing.text}
        onMake={makeToken}
        onBack={() => setSharing(undefined)}
        onSite={() => window.open(sharing.site, "_blank", "noopener")}
      />
    );

  const item = graph.items.find((row) => row.id === selected);
  // Only rows this graph has: picking another graph in the picker leaves nothing to point at.
  const pointed = focus.filter((id) => graph.items.some((row) => row.id === id));
  const tags = graph.tags.filter((tag) => tag.count > 0);
  const toggleTag = (tag: string) =>
    setFilter((current) =>
      current.includes(tag) ? current.filter((name) => name !== tag) : [...current, tag],
    );

  // The file the row is opens in the same viewer as a PDF: both are project files once downloaded.
  const openFile = (id: string, download: (id: string) => Promise<string>) => {
    setPdf({ id });
    download(id).then(
      (path) => {
        setPdf(undefined);
        setReading({ id, pdf: path });
      },
      (reason: Error) => setPdf({ id, problem: reason.message }),
    );
  };

  return (
    <FileDrop label={graphLabel(name ?? "")} onFiles={dropFiles}>
      <div className="timeline-bar">
        {onGallery ? (
          <button type="button" className="timeline-button" onClick={onGallery}>
            Graphs
          </button>
        ) : null}
        <GraphPicker graphs={graphs} name={name} pick={pick} holdersOf={holdersOf} />
        {pointed.length ? (
          <button type="button" className="timeline-chip" aria-pressed onClick={onClearFocus}>
            {pointed.length} {pointed.length === 1 ? "row" : "rows"} pointed at
            <span className="timeline-count">Show all</span>
          </button>
        ) : null}
        {tags.map((tag) => (
          <button
            key={tag.name}
            type="button"
            className="timeline-chip"
            aria-pressed={filter.includes(tag.name)}
            onClick={() => toggleTag(tag.name)}
          >
            <span className="timeline-dot" style={{ background: tag.color || "var(--muted)" }} />
            {tag.name}
            <span className="timeline-count">{tag.count}</span>
          </button>
        ))}
        <span className="timeline-total">
          {graph.items.length} {graph.items.length === 1 ? "row" : "rows"}
        </span>
        {notice ? (
          <span className="timeline-notice" role="status" data-bad={notice.bad || undefined}>
            {notice.text}
          </span>
        ) : null}
        {agents}
        <fieldset className="timeline-switch" aria-label="View">
          {GRAPH_VIEWS.map(({ id, label, icon }) => (
            <button
              key={id}
              type="button"
              className="timeline-view"
              aria-label={label}
              aria-pressed={view === id}
              onClick={() => {
                setView(id);
                localStorage.setItem(viewKey, id);
              }}
            >
              <Icon name={icon} size={14} />
            </button>
          ))}
        </fieldset>
        <Popover label="Graph actions" className="timeline-more" trigger={<Icon name="overflow" size={14} />}>
          {(close) => (
            <>
              <button
                type="button"
                role="menuitem"
                className="header-menu-item"
                onClick={() => {
                  close();
                  picker.current?.click();
                }}
              >
                Add files…
              </button>
              <button
                type="button"
                role="menuitem"
                className="header-menu-item"
                onClick={() => {
                  close();
                  handoff().then(setSharing, (reason: Error) =>
                    setNotice({ text: reason.message, bad: true }),
                  );
                }}
              >
                Give to an agent
              </button>
              <button
                type="button"
                role="menuitem"
                className="header-menu-item"
                onClick={() => {
                  close();
                  void openOnSite(core, name);
                }}
              >
                Open on site
              </button>
            </>
          )}
        </Popover>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          aria-label="Add files"
          onChange={(event) => {
            dropFiles([...(event.target.files ?? [])]);
            event.target.value = "";
          }}
        />
      </div>
      {graph.items.length === 0 ? (
        <Empty
          icon="knowledge"
          title="No rows in this graph"
          hint="Promote a row from the backlog, or add one."
        />
      ) : view === "table" ? (
        <GraphTable
          graph={graph}
          filter={filter}
          focus={pointed}
          selected={selected}
          onSelect={setSelected}
        />
      ) : (
        <TimelineCanvas
          key={`${view}:${name ?? ""}`}
          mode={view}
          graph={graph}
          filter={filter}
          focus={pointed}
          selected={selected}
          onSelect={setSelected}
        />
      )}
      {item && graph.items.length > 0 ? (
        <PaneGutter
          axis="y"
          begin={(gutter) => {
            // Picture above, strip below: the strip gives or takes what the boundary moves, both keep a minimum.
            const picture = gutter.previousElementSibling?.getBoundingClientRect().height ?? 0;
            const strip = gutter.nextElementSibling?.getBoundingClientRect().height ?? 0;
            const max = Math.max(PANE_MIN_HEIGHT, picture + strip - PANE_MIN_HEIGHT);
            return (delta) => setDetailHeight(Math.min(max, Math.max(PANE_MIN_HEIGHT, strip - delta)));
          }}
          onReset={() => setDetailHeight(undefined)}
        />
      ) : null}
      {item ? (
        <DetailStrip
          graph={graph}
          height={detailHeight}
          id={item.id}
          onUpdate={update}
          onArchive={(id) => {
            move(id, "archive");
            setSelected(undefined);
          }}
          onSelect={setSelected}
          onRead={(id) => setReading({ id })}
          onOpenPdf={(id) => openFile(id, openPdf)}
          onOpenOriginal={(id) => openFile(id, openOriginal)}
          opening={pdf?.id === item.id && !pdf.problem}
          pdfProblem={pdf?.id === item.id ? pdf.problem : undefined}
          confirming={confirming}
          onConfirmDelete={setConfirming}
          onDelete={(id) => {
            setConfirming(false);
            detach(id);
          }}
          onClose={() => setSelected(undefined)}
        />
      ) : null}
    </FileDrop>
  );
}

/** The picture: lanes, edges and nodes in one SVG that pans by dragging and zooms with the wheel. */
function TimelineCanvas({
  mode,
  graph,
  filter,
  focus,
  selected,
  onSelect,
}: {
  mode: "graph" | "timeline";
  graph: GraphFile;
  filter: string[];
  focus: string[];
  selected?: string;
  onSelect: (id?: string) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const markerId = `cites-arrow-${useId().replace(/:/g, "")}`;
  // A similar topic starts hidden when a stronger link exists, so those read first.
  // The canvas remounts when the graph changes, which brings this default back.
  const [hidden, setHidden] = useState<string[]>(() =>
    graph.edges.some((edge) => edge.kind !== "related") ? ["related"] : [],
  );
  const hiddenSet = new Set(hidden);
  const kinds = LINK_ORDER.filter((kind) => graph.edges.some((edge) => edge.kind === kind));
  // The window's shape. The lanes lay out for it, so they fill the height the detail strip leaves.
  const [size, setSize] = useState({ width: 0, height: 0 });
  const aspect = size.width ? Math.round((size.height / size.width) * 50) / 50 : 0;
  // One canvas draws both: the network is a timeline-shaped layout with no lanes.
  const timeline = useMemo(
    () =>
      mode === "graph"
        ? // One layout unit is one pixel, so nodes keep their size however small the pane is.
          layoutNetwork(graph, Math.max(size.width, 240), Math.max(size.height, 180))
        : layoutTimeline(graph, aspect),
    [mode, graph, aspect, size],
  );
  const [hover, setHover] = useState<string>();
  // Absent until the user pans or zooms: the whole timeline shows, and follows the graph as it grows.
  const [view, setView] = useState<ViewBox>();
  const drag = useRef<{ x: number; y: number; moved: boolean }>(null);
  const whole = { x: 0, y: 0, w: timeline.width, h: timeline.height };
  const box = view ?? whole;

  // Pointer position as a 0-1 fraction of the visible box. The screen matrix accounts for letterboxing.
  const fractionAt = (clientX: number, clientY: number, within: ViewBox) => {
    const screen = svg.current?.getScreenCTM();
    if (!screen) return { x: 0.5, y: 0.5 };
    const at = new DOMPoint(clientX, clientY).matrixTransform(screen.inverse());
    return { x: (at.x - within.x) / within.w, y: (at.y - within.y) / within.h };
  };

  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const watch = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      // Rounded to 8px, so dragging a boundary does not lay out on every pixel.
      if (width > 0) setSize({ width: Math.round(width / 8) * 8, height: Math.round(height / 8) * 8 });
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, []);

  // Native listener: React's wheel handler is passive and could not stop the page from scrolling.
  // biome-ignore lint/correctness/useExhaustiveDependencies: fractionAt only reads refs and its arguments
  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      setView((current) => {
        const now = current ?? { x: 0, y: 0, w: timeline.width, h: timeline.height };
        return zoomViewBoxAt(
          now,
          timeline,
          fractionAt(event.clientX, event.clientY, now),
          wheelZoomFactor(event.deltaY),
        );
      });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [timeline]);

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || (event.target as Element).closest(".timeline-node")) return;
    drag.current = { x: event.clientX, y: event.clientY, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent) => {
    const start = drag.current;
    const scale = svg.current?.getScreenCTM()?.a;
    if (!start || !scale) return;
    const [dx, dy] = [event.clientX - start.x, event.clientY - start.y];
    if (Math.hypot(dx, dy) > 3) start.moved = true;
    setView({ ...box, x: box.x - dx / scale, y: box.y - dy / scale });
    drag.current = { ...start, x: event.clientX, y: event.clientY };
  };
  const onPointerUp = (event: PointerEvent) => {
    if (!drag.current) return;
    // A click on the empty canvas drops the selection. A drag does not.
    if (!drag.current.moved) onSelect(undefined);
    drag.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
  };

  // Rows an agent pointed at (from its chat card) are the only ones drawn in full, and ringed.
  const pointed = new Set(focus);
  const shown = new Set(
    timeline.nodes
      .filter((node) =>
        pointed.size ? pointed.has(node.id) : !filter.length || node.tags.some((tag) => filter.includes(tag)),
      )
      .map((node) => node.id),
  );
  // Titles show only for the row under the pointer and the picked one, so the picture stays quiet.
  // Few rows in the graph view are all named, so a small pane still reads. Otherwise titles wait for hover.
  const nameAll = mode === "graph" && timeline.nodes.length <= 14 && pointed.size === 0;
  const labelled = timeline.nodes.filter(
    (node) => nameAll || node.id === hover || node.id === selected || pointed.has(node.id),
  );

  return (
    <div className="timeline-canvas">
      <svg
        ref={svg}
        className="timeline-svg"
        data-own-zoom
        role="img"
        aria-label={mode === "graph" ? "Graph of the rows" : "Timeline of the graph"}
        viewBox={viewBoxAttr(box)}
        preserveAspectRatio="xMidYMin meet"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={() => setView(undefined)}
      >
        <TimelineDrawing
          timeline={timeline}
          shown={shown}
          selected={selected}
          focus={pointed}
          labelled={labelled}
          nameAll={nameAll}
          hidden={hiddenSet}
          markerId={markerId}
          onSelect={(id) => onSelect(id === selected ? undefined : id)}
          onHover={setHover}
        />
      </svg>
      {kinds.length > 0 ? (
        <p className="timeline-legend">
          {kinds.map((kind) => {
            const shownKind = !hiddenSet.has(kind);
            return (
              <button
                key={kind}
                type="button"
                className="timeline-link-key"
                aria-pressed={shownKind}
                title={shownKind ? "Hide these links" : "Show these links"}
                onClick={() =>
                  setHidden((current) =>
                    current.includes(kind) ? current.filter((other) => other !== kind) : [...current, kind],
                  )
                }
              >
                <svg width="28" height="10" aria-hidden="true">
                  <path
                    className="timeline-edge"
                    data-kind={kind}
                    d="M1 4H21"
                    markerEnd={kind === "cites" ? `url(#${markerId})` : undefined}
                  />
                </svg>
                {LINK_LABEL[kind]}
              </button>
            );
          })}
        </p>
      ) : null}
    </div>
  );
}

/** Every row as a table, newest first, narrowed by the tag chips. */
function GraphTable({
  graph,
  filter,
  focus,
  selected,
  onSelect,
}: {
  graph: GraphFile;
  filter: string[];
  focus: string[];
  selected?: string;
  onSelect: (id?: string) => void;
}) {
  const rows = graph.items
    .filter((row) =>
      focus.length ? focus.includes(row.id) : !filter.length || row.tags.some((tag) => filter.includes(tag)),
    )
    .sort((a, b) => (b.published ?? b.added).localeCompare(a.published ?? a.added));
  return (
    <div className="timeline-table-wrap">
      <table className="timeline-table">
        <thead>
          <tr>
            <th>Title</th>
            <th>Tags</th>
            <th>Date</th>
            <th>Read</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.id}
              aria-selected={row.id === selected}
              onClick={() => onSelect(row.id === selected ? undefined : row.id)}
            >
              <td>{row.title}</td>
              <td>{row.tags.join(", ")}</td>
              <td>{row.published ?? row.added}</td>
              <td>{row.read ? "Yes" : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One edge of the picked row, seen from that row, and the row edits that remove it. */
export type RowLink = {
  relation: "cites" | "cited by" | "same interface" | "similar topic";
  other: string;
  names: string[]; // the interfaces and entity names both rows share, as a label on the line
  removal: { id: string; patch: GraphPatch }[];
};

/**
 * The row's links, one per other row, of the strongest kind. A citation lives in the citing row's `cites`; a
 * similar topic may be written on either row or both, so removing it edits every row that names the other.
 * A shared interface has no single edit to remove it: change the name on the row instead.
 */
export function linksOf(graph: GraphFile, id: string): RowLink[] {
  const rows = new Map(graph.items.map((row) => [row.id, row]));
  const links: RowLink[] = [];
  for (const edge of graph.edges) {
    if (edge.from !== id && edge.to !== id) continue;
    const other = edge.from === id ? edge.to : edge.from;
    const names = [...(edge.interfaces ?? []), ...(edge.concepts ?? [])];
    if (edge.kind === "cites") {
      const citing = rows.get(edge.from);
      if (!citing) continue;
      links.push({
        relation: edge.from === id ? "cites" : "cited by",
        other,
        names,
        removal: [{ id: citing.id, patch: { cites: citing.cites.filter((cited) => cited !== edge.to) } }],
      });
    } else if (edge.kind === "related") {
      const removal = [
        [edge.from, edge.to],
        [edge.to, edge.from],
      ].flatMap(([from, to]) => {
        const row = rows.get(from);
        return row?.related.includes(to)
          ? [{ id: from, patch: { related: row.related.filter((other) => other !== to) } }]
          : [];
      });
      links.push({ relation: "similar topic", other, names, removal });
    } else {
      links.push({ relation: "same interface", other, names, removal: [] });
    }
  }
  return links;
}

const fileSize = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 ** 2
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1024 ** 2).toFixed(1)} MB`;

/** What the picked row says, and the few things you can do to it. */
export function DetailStrip({
  graph,
  id,
  onUpdate,
  onArchive,
  onSelect,
  onRead,
  onOpenPdf,
  onOpenOriginal,
  opening,
  pdfProblem,
  confirming,
  onConfirmDelete,
  onDelete,
  onClose,
  height,
}: {
  graph: GraphFile;
  /** Dragged height in px; absent sizes to content. */
  height?: number;
  id: string;
  onUpdate: (id: string, patch: GraphPatch) => void;
  onArchive: (id: string) => void;
  onSelect: (id: string) => void;
  onRead: (id: string) => void;
  onOpenPdf: (id: string) => void;
  onOpenOriginal: (id: string) => void;
  opening: boolean;
  pdfProblem?: string;
  confirming: boolean;
  onConfirmDelete: (confirming: boolean) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}) {
  const row = graph.items.find((item) => item.id === id);
  if (!row) return null;
  const titles = new Map(graph.items.map((item) => [item.id, item.title]));
  const colors = new Map(graph.tags.map((tag) => [tag.name, tag.color]));
  const frontier = graph.frontier.includes(id);
  // Agent-written insights live in meta; each renders only when present.
  const meta = (key: string) => {
    const value = row.meta?.[key];
    return typeof value === "string" && value ? value : undefined;
  };
  const novelty = meta("novelty");
  const addsLines = (meta("adds") ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const bullets = addsLines.some((line) => line.startsWith("- "));
  const aiShare = Number(meta("pangram_ai"));

  return (
    <section
      className="timeline-detail"
      aria-label="Selected row"
      style={height ? { height, maxHeight: "none" } : undefined}
    >
      <header>
        <h3>{row.title}</h3>
        <button type="button" className="timeline-quiet" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </header>
      <p className="timeline-meta">
        {[row.kind, row.published ?? row.added, frontier ? "frontier" : undefined]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {/* A `lilac:` or `file:` link only names a file; the buttons below open it. */}
      {row.links
        .filter((link) => !/^(lilac|file):/.test(link))
        .map((link) => (
          <a key={link} className="timeline-link" href={link} target="_blank" rel="noreferrer noopener">
            {link.replace(/^https?:\/\/(www\.)?/, "")}
          </a>
        ))}
      {row.original ? (
        <p className="timeline-meta">
          {row.original.path} · {fileSize(row.original.bytes)}
        </p>
      ) : null}
      {row.tags.length > 0 ? (
        <p className="timeline-tags">
          {row.tags.map((tag) => (
            <span key={tag} className="timeline-tag">
              <span className="timeline-dot" style={{ background: colors.get(tag) || "var(--muted)" }} />
              {tag}
            </span>
          ))}
        </p>
      ) : null}
      {row.note ? <p className="timeline-note">{row.note}</p> : null}
      {/* The paper's own abstract comes first. The AI overview only stands in for one that is missing. */}
      {row.abstract || row.overview ? (
        <div className="timeline-summary">
          <span className="timeline-relation">{row.abstract ? "Abstract" : "AI-generated"}</span>
          <p className="timeline-overview">{row.abstract || row.overview}</p>
        </div>
      ) : null}
      {addsLines.length > 0 ? (
        // "- " lines render as a bulleted list; plain text falls back to a paragraph.
        <div className="timeline-adds">
          <span className="timeline-relation">Adds</span>
          {bullets ? (
            <ul>
              {addsLines.map((line) => (
                <li key={line}>{line.slice(2)}</li>
              ))}
            </ul>
          ) : (
            <p>{addsLines.join(" ")}</p>
          )}
        </div>
      ) : null}
      {novelty ? (
        <p className="timeline-novelty">
          <span className="timeline-pill">{novelty}</span>
          {meta("novelty_note")}
        </p>
      ) : null}
      {meta("pangram_ai") !== undefined && Number.isFinite(aiShare) ? (
        <p className="timeline-meta">AI text: {Math.round(aiShare * 100)}%</p>
      ) : null}
      {linksOf(graph, id).map((link) => (
        <p key={`${link.relation}:${link.other}`} className="timeline-edge-row">
          <span className="timeline-relation">{link.relation}</span>
          <button
            type="button"
            className="timeline-quiet timeline-other"
            onClick={() => onSelect(link.other)}
          >
            {titles.get(link.other) ?? link.other}
          </button>
          {link.names.length > 0 ? <span className="timeline-meta">{link.names.join(", ")}</span> : null}
          {link.removal.length > 0 ? (
            <button
              type="button"
              className="timeline-quiet"
              aria-label={`Remove ${link.relation} ${titles.get(link.other) ?? link.other}`}
              onClick={() => {
                for (const { id: owner, patch } of link.removal) onUpdate(owner, patch);
              }}
            >
              ×
            </button>
          ) : null}
        </p>
      ))}
      <div className="timeline-actions">
        {row.artefact ? (
          <button
            type="button"
            className="timeline-button"
            aria-label="Read artefact"
            onClick={() => onRead(id)}
          >
            Read
            {row.highlights?.length ? <span className="timeline-count">{row.highlights.length}</span> : null}
          </button>
        ) : null}
        {row.original ? (
          <button
            type="button"
            className="timeline-button"
            disabled={opening}
            onClick={() => onOpenOriginal(id)}
          >
            {opening ? "Opening file…" : "Open file"}
          </button>
        ) : null}
        {row.pdf ? (
          <button type="button" className="timeline-button" disabled={opening} onClick={() => onOpenPdf(id)}>
            {opening ? "Opening PDF…" : "Open PDF"}
          </button>
        ) : null}
        <button type="button" className="timeline-button" onClick={() => onUpdate(id, { read: !row.read })}>
          {row.read ? "Mark unread" : "Mark read"}
        </button>
        <button type="button" className="timeline-button" onClick={() => onArchive(id)}>
          Archive
        </button>
        {row.artefact ? (
          // Deleting asks twice: the file and its marks go, though the row and its PDF stay.
          confirming ? (
            <>
              <button type="button" className="timeline-button timeline-danger" onClick={() => onDelete(id)}>
                Confirm delete
              </button>
              <button type="button" className="timeline-button" onClick={() => onConfirmDelete(false)}>
                Cancel
              </button>
            </>
          ) : (
            <button type="button" className="timeline-button" onClick={() => onConfirmDelete(true)}>
              Delete artefact
            </button>
          )
        ) : null}
      </div>
      {pdfProblem ? <p className="timeline-problem">{pdfProblem}</p> : null}
    </section>
  );
}
