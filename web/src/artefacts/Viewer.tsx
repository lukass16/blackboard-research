import { type AnnotationOp, annotateHtml, readAnnotations } from "@lilac/artefact-viewer";
import {
  AnnotationBarToggle,
  AnnotationList,
  ArtefactOutline,
  ArtefactViewer,
  type ArtefactViewerHandle,
} from "@lilac/artefact-viewer/react";
import { useRef, useState } from "react";
import type { Bridge, Opened, Project } from "../home/bridge";
import { Empty } from "../shell/Empty";
import { PaneIcon } from "../shell/PaneToggles";
import { TitleBar } from "../TitleBar";
import { AnnotationBarPref } from "./annotation-bar";
import { lilacHost } from "./host";
import { useReadingFont } from "./reading-font";

/**
 * A standalone HTML viewer: one file opened from Finder, shown in the same locked-down frame as an artefact,
 * in the full mode with every annotation tool. It needs no project and no core, so it paints as soon as the
 * shell hands over the file, and marks save into the file itself through the desktop shell.
 * Left: the page's outline and its marks. Right: a chat about this file, which is Lilac's own window, so it
 * goes through "Open in Lilac": into the project that holds the file, or into one the user picks.
 */
export function Viewer({
  opened,
  bridge,
  onClose,
  onOpenedInLilac,
}: {
  opened: Opened;
  bridge: Bridge;
  onClose: () => void;
  onOpenedInLilac: () => void;
}) {
  const readingFont = useReadingFont();
  const [html, setHtml] = useState(opened.html);
  const [side, setSide] = useState(false);
  const [detached, setDetached] = useState<string[]>([]);
  const [saveError, setSaveError] = useState<string>();
  const [projects, setProjects] = useState<Project[]>();
  const [openError, setOpenError] = useState<string>();
  const viewer = useRef<ArtefactViewerHandle>(null);
  const saveOpened = bridge.saveOpened;

  async function annotate(op: AnnotationOp) {
    if (html === undefined || !saveOpened) return;
    const next = annotateHtml(html, op);
    setHtml(next);
    setSaveError((await saveOpened(next)).error);
  }

  // The project list is read only when asked for, so the viewer itself stays fast.
  async function openInLilac() {
    const outcome = await bridge.openInLilac?.();
    if (outcome?.error) setOpenError(outcome.error);
    else if (outcome?.choose) setProjects((await bridge.state()).projects.filter((item) => !item.missing));
    else onOpenedInLilac();
  }

  async function addTo(project: Project, mode: "copy" | "link") {
    const outcome = await bridge.addToProject?.(project.path, mode);
    if (outcome?.error) setOpenError(outcome.error);
    else onOpenedInLilac();
  }

  const recent = projects?.toSorted((a, b) => (b.lastOpened ?? 0) - (a.lastOpened ?? 0)).slice(0, 6);
  const error = saveError ? `Not saved: ${saveError}` : openError;

  return (
    <AnnotationBarPref>
      <div className="app viewer">
        <TitleBar onProjects={onClose}>
          <button
            type="button"
            className={side ? "viewer-toggle on" : "viewer-toggle"}
            aria-pressed={side}
            onClick={() => setSide(!side)}
          >
            <PaneIcon side="left" filled={side} />
            Outline
          </button>
          <span className="titlebar-status">{error ?? opened.name}</span>
          {saveOpened ? <AnnotationBarToggle className="viewer-toggle" /> : null}
          <button type="button" className="viewer-toggle" onClick={openInLilac}>
            Chat
            <PaneIcon side="right" filled={false} />
          </button>
          <button type="button" className="viewer-open" onClick={openInLilac}>
            Open in Blackboard
          </button>
        </TitleBar>
        {recent ? (
          <div className="viewer-add" role="dialog" aria-label="Add to a project">
            <p>This file is not in a project yet. Add it to one to open it in Blackboard.</p>
            {recent.length === 0 ? <p className="viewer-add-empty">No projects yet.</p> : null}
            {recent.map((project) => (
              <div key={project.path} className="viewer-add-row">
                <span>{project.name}</span>
                <button type="button" onClick={() => addTo(project, "copy")}>
                  Copy
                </button>
                <button
                  type="button"
                  title="Share one file: marks made in Blackboard land in the original"
                  onClick={() => addTo(project, "link")}
                >
                  Link
                </button>
              </div>
            ))}
            <button type="button" className="viewer-add-cancel" onClick={() => setProjects(undefined)}>
              Cancel
            </button>
          </div>
        ) : null}
        {html === undefined ? (
          <Empty icon="artefact" title="Can't open this file" hint={opened.error} />
        ) : (
          <div className="viewer-row">
            {side ? (
              <aside className="viewer-pane" aria-label="Outline and marks">
                <ArtefactOutline html={html} onGoTo={(heading) => viewer.current?.goTo(heading)} />
                <AnnotationList
                  items={readAnnotations(html)}
                  detached={detached}
                  onReveal={(id) => viewer.current?.reveal(id)}
                />
              </aside>
            ) : null}
            <div className="viewer-body">
              <ArtefactViewer
                ref={viewer}
                html={html}
                title={opened.name}
                host={lilacHost}
                mode="full"
                onAnnotate={saveOpened ? annotate : undefined}
                toggle="host"
                readingFont={readingFont}
                onDetached={setDetached}
              />
            </div>
          </div>
        )}
      </div>
    </AnnotationBarPref>
  );
}
