import { useContext, useEffect, useRef, useState } from "react";
import { ArtefactList, ArtefactView } from "../artefacts/ArtefactPanel";
import type { Placement } from "../artefacts/placement";
import type { Core } from "../core";
import { ContextMenu, type MenuItem, type MenuPoint } from "../shell/ContextMenu";
import { Icon } from "../shell/Icon";
import { PaneSlot } from "../shell/pane-slot";
import { Tooltip } from "../shell/Tooltip";
import type { ViewerTabs } from "../workspace/windows";
import { FileViewer } from "./FileViewer";
import { messageOf, PdfActions } from "./PdfActions";
import { viewerKind } from "./viewer-kind";

type TabActions = {
  onSelect: (path: string) => void;
  onShowList: () => void;
  onClose: (path: string) => void;
  onOpenInNewWindow: (path: string) => void;
};

/** A tab's right-click actions beyond "Open in new window": a PDF's artefact and graph actions. */
type PdfMenu = { onConvert: (path: string) => void; onAddToGraph: (path: string, at: MenuPoint) => void };

const isPdf = (path: string) => viewerKind(path) === "pdf";

/**
 * The viewer's tab row: artefacts and PDFs side by side, each marked by its kind's icon. The first button
 * shows the list of artefacts. Click switches, × or a middle click closes, right click offers "Open in new
 * window" (and a PDF's own actions). Overflow scrolls sideways.
 */
export function ViewerTabStrip({
  viewer,
  onSelect,
  onShowList,
  onClose,
  onOpenInNewWindow,
  pdfMenu,
}: { viewer: ViewerTabs; pdfMenu?: PdfMenu } & TabActions) {
  const strip = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ path: string; at: MenuPoint }>();
  const tabs = viewer.tabs ?? [];
  // The active tab scrolls into view, so a file opened from elsewhere is never hidden in the overflow.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new active tab is the trigger
  useEffect(() => {
    strip.current
      ?.querySelector(".viewer-tab.is-active")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [viewer.active]);

  const menuItems = (path: string, at: MenuPoint): MenuItem[] => [
    { label: "Open in new window", icon: "popout", onSelect: () => onOpenInNewWindow(path) },
    ...(pdfMenu && isPdf(path)
      ? [
          {
            label: "Convert to artefact",
            icon: "artefact" as const,
            onSelect: () => pdfMenu.onConvert(path),
          },
          {
            label: "Add to knowledge graph",
            icon: "knowledge" as const,
            onSelect: () => pdfMenu.onAddToGraph(path, at),
          },
        ]
      : []),
  ];

  return (
    <div
      ref={strip}
      className="viewer-tabs"
      role="tablist"
      aria-label="Open artefacts and PDFs"
      // A plain mouse wheel scrolls the strip sideways.
      onWheel={(event) => {
        if (strip.current) strip.current.scrollLeft += event.deltaY;
      }}
    >
      <Tooltip label="All artefacts">
        <button
          type="button"
          role="tab"
          aria-selected={!viewer.active}
          aria-label="All artefacts"
          className={viewer.active ? "viewer-tab-list" : "viewer-tab-list is-active"}
          onClick={onShowList}
        >
          <Icon name="artefact" size={13} />
        </button>
      </Tooltip>
      {tabs.map((path) => {
        const name = path.split("/").pop() ?? path;
        const active = path === viewer.active;
        return (
          <div key={path} className={active ? "viewer-tab is-active" : "viewer-tab"}>
            <Tooltip label={path}>
              <button
                type="button"
                role="tab"
                aria-selected={active}
                className="viewer-tab-name"
                onClick={() => onSelect(path)}
                // Keeps the browser's middle-click autoscroll from starting.
                onMouseDown={(event) => event.button === 1 && event.preventDefault()}
                onAuxClick={(event) => event.button === 1 && onClose(path)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  setMenu({ path, at: { x: event.clientX, y: event.clientY } });
                }}
              >
                <Icon name={isPdf(path) ? "file" : "artefact"} size={12} />
                <span>{isPdf(path) ? name : name.replace(/\.html$/i, "")}</span>
              </button>
            </Tooltip>
            <button
              type="button"
              className="viewer-tab-close"
              aria-label={`Close ${name}`}
              onClick={() => onClose(path)}
            >
              <Icon name="close" size={10} />
            </button>
          </div>
        );
      })}
      {menu ? (
        <ContextMenu at={menu.at} items={menuItems(menu.path, menu.at)} onClose={() => setMenu(undefined)} />
      ) : null}
    </div>
  );
}

/**
 * The one viewer: a tab row over open artefacts and PDFs. Every tab stays mounted and only the active one
 * shows, so each keeps its own page, zoom and scroll. Only the active one puts its controls in the pane
 * header. With no tab active it shows the list of artefacts.
 */
export function ViewerTabsView({
  core,
  viewer,
  placement,
  onOpenArtefact,
  ...actions
}: {
  core?: Core;
  viewer: ViewerTabs;
  placement: Placement;
  onOpenArtefact: (path: string) => void;
} & TabActions) {
  const slot = useContext(PaneSlot);
  // Per PDF: what a menu action last said ("Adding…", "In reading", or why not).
  const [notes, setNotes] = useState<Record<string, string>>({});
  // Per PDF: bumped when the menu starts a conversion, so its header control asks where it stands.
  const [converted, setConverted] = useState<Record<string, number>>({});
  // Several synced graphs: the user picks the one the PDF joins.
  const [choose, setChoose] = useState<{ path: string; names: string[]; at: MenuPoint }>();
  const note = (path: string, text: string) => setNotes((all) => ({ ...all, [path]: text }));

  async function addToGraph(path: string, at: MenuPoint, graph?: string) {
    if (!core) return;
    note(path, "Adding…");
    await core.call("graphs/addPdf", { path, graph }).then(
      (answer) => {
        if (!("choose" in answer)) return note(path, `In ${answer.name}`);
        note(path, "");
        setChoose({ path, names: answer.choose, at });
      },
      (error) => note(path, messageOf(error)),
    );
  }

  async function convert(path: string) {
    if (!core) return;
    note(path, "");
    await core.call("pdfs/convert", { path }).then(
      () => setConverted((all) => ({ ...all, [path]: (all[path] ?? 0) + 1 })),
      (error) => note(path, messageOf(error)),
    );
  }

  return (
    <div className="viewer-tabbed">
      <ViewerTabStrip
        viewer={viewer}
        {...actions}
        pdfMenu={core ? { onConvert: (path) => void convert(path), onAddToGraph: addToGraph } : undefined}
      />
      {choose ? (
        <ContextMenu
          at={choose.at}
          items={choose.names.map((name) => ({
            label: `Add to ${name}`,
            icon: "knowledge",
            onSelect: () => void addToGraph(choose.path, choose.at, name),
          }))}
          onClose={() => setChoose(undefined)}
        />
      ) : null}
      {viewer.active ? null : (
        <div className="viewer-tab-body">
          <ArtefactList />
        </div>
      )}
      {(viewer.tabs ?? []).map((path) => (
        <div key={path} className="viewer-tab-body" hidden={path !== viewer.active}>
          <PaneSlot value={path === viewer.active ? slot : null}>
            {isPdf(path) ? (
              <>
                <FileViewer core={core} path={path} />
                {core ? (
                  <PdfActions
                    core={core}
                    path={path}
                    note={notes[path]}
                    asked={converted[path] ?? 0}
                    onOpenArtefact={onOpenArtefact}
                  />
                ) : null}
              </>
            ) : (
              <ArtefactView core={core} path={path} placement={placement} />
            )}
          </PaneSlot>
        </div>
      ))}
    </div>
  );
}
