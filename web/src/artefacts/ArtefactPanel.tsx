import type { AiPassage } from "@lilac/artefact-viewer";
import { ArtefactViewer } from "@lilac/artefact-viewer/react";
import type { ArtefactEntry } from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import type { Core } from "../core";
import { Empty } from "../shell/Empty";
import { PaneControls } from "../shell/pane-slot";
import { useApp } from "../workspace/app-context";
import { relativeTime } from "../workspace/chat";
import { lilacHost } from "./host";
import type { Placement } from "./placement";
import { useReadingFont } from "./reading-font";

/** "Numerics · 2 hours ago". Who made it and when, nothing more. */
const byline = (entry: ArtefactEntry) =>
  [entry.createdBy, relativeTime(entry.createdAt ? Date.parse(entry.createdAt) : entry.modifiedAt)]
    .filter(Boolean)
    .join(" · ");

/** One artefact, or the list of all of them when none is chosen. `placement` is where this copy is drawn. */
export function ArtefactPanel({
  path,
  placement,
  aiPassages,
}: {
  path?: string;
  placement: Placement;
  /** Pangram's AI-written passages for this artefact. When there are any, the header offers "See AI". */
  aiPassages?: AiPassage[];
}) {
  const { core } = useApp();
  return path ? (
    <ArtefactView key={path} core={core} path={path} placement={placement} aiPassages={aiPassages} />
  ) : (
    <ArtefactList />
  );
}

/** One artefact, re-read whenever its file changes (an agent writing it, or another process). */
export function ArtefactView({
  core,
  path,
  placement,
  aiPassages,
}: {
  core?: Core;
  path: string;
  placement: Placement;
  aiPassages?: AiPassage[];
}) {
  const readingFont = useReadingFont();
  // Off by default: the page reads as written until the reader asks to see the AI passages.
  const [seeAi, setSeeAi] = useState(false);
  const [loaded, setLoaded] = useState<{ html: string; entry: ArtefactEntry } | { error: string }>();

  useEffect(() => {
    if (!core) return;
    let live = true;
    const read = () =>
      core.call("artefacts/read", { path }).then(
        (result) => {
          if (!live) return;
          setLoaded(result);
        },
        (error: Error) => live && setLoaded({ error: error.message }),
      );
    void read();
    const off = core.on("artefacts/changed", (changed) => {
      if (changed.path === path) void read();
    });
    return () => {
      live = false;
      off();
    };
  }, [core, path]);

  if (!loaded) return null;
  if ("error" in loaded)
    return <Empty icon="artefact" title="Can't open this artefact" hint={loaded.error} />;
  // No onAnnotate: the viewer stays read-only, so the draw tools never appear.
  return (
    <div className="artefact-panel" data-own-zoom>
      {aiPassages?.length ? (
        <PaneControls>
          <button
            type="button"
            className="ai-toggle"
            aria-pressed={seeAi}
            title="Shade the passages Pangram judged AI-written; darker means more likely"
            onClick={() => setSeeAi(!seeAi)}
          >
            See AI
          </button>
        </PaneControls>
      ) : null}
      <ArtefactViewer
        html={loaded.html}
        title={loaded.entry.title}
        host={lilacHost}
        mode={placement === "central" ? "full" : "compact"}
        readingFont={readingFont}
        aiHighlights={aiPassages}
        showAi={seeAi}
      />
    </div>
  );
}

/** Every artefact, newest first. Notes and kept views, then fresh views from the chat. */
export function ArtefactList() {
  const { artefacts, openArtefact } = useApp();
  if (artefacts.length === 0)
    return (
      <Empty icon="artefact" title="No artefacts yet" hint="Notes and views agents write show up here." />
    );
  return (
    <div className="list-view artefact-list">
      <ul>
        {artefacts.map((entry) => (
          <li key={entry.path}>
            <button type="button" className="artefact-row" onClick={() => openArtefact(entry.path)}>
              <span className="artefact-row-title">{entry.title}</span>
              <span className="artefact-row-meta">
                {entry.type}
                {entry.kept ? "" : " · not kept"}
                {` · ${byline(entry)}`}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
