import type { AiPassage, AnnotationOp } from "@lilac/artefact-viewer";
import {
  AnnotationBarContext,
  ArtefactViewer,
  type ArtefactViewerHandle,
} from "@lilac/artefact-viewer/react";
import type { ArtefactEntry } from "@lilac/core/protocol";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ClaimBar } from "../claims/ClaimBar";
import { CLAIM_EVENT, type ClaimFocus } from "../claims/ClaimGraph";
import { applyLab, claimFromHighlight, type LabAction } from "../claims/model";
import { citeClaim, paperHtml, pdfOf, readPaper } from "../claims/paper";
import type { Core } from "../core";
import { Empty } from "../shell/Empty";
import { PaneControls } from "../shell/pane-slot";
import { useApp } from "../workspace/app-context";
import { relativeTime } from "../workspace/chat";
import { lilacHost } from "./host";
import type { Placement } from "./placement";
import { useReadingFont } from "./reading-font";

// pdf.js loads only when an uploaded paper opens.
const PaperPdf = lazy(() => import("../claims/PaperPdf").then((module) => ({ default: module.PaperPdf })));

/** The composer listens for this and drops the passage into the draft. */
export const CITE_EVENT = "blackboard-cite";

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
  // A click on a highlight. Absent, the file's own open claim is the one the buttons use.
  const [picked, setPicked] = useState<string>();
  const viewer = useRef<ArtefactViewerHandle>(null);
  const htmlRef = useRef("");
  // The highlight bar starts open on a paper, so a person can mark a passage without hunting for it.
  const [barOpen, setBarOpen] = useState(true);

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

  const paper = loaded && "html" in loaded ? readPaper(loaded.html) : undefined;
  if (loaded && "html" in loaded) htmlRef.current = loaded.html;
  // A new claim from the run, or a claim picked in the chat's graph, takes over from a click on the page.
  const fileSelected = paper?.selected;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new open claim in the file is the trigger
  useEffect(() => setPicked(undefined), [fileSelected]);
  useEffect(() => {
    const onClaim = (event: Event) => {
      const focus = (event as CustomEvent<ClaimFocus>).detail;
      if (focus?.path === path) setPicked(focus.id);
    };
    window.addEventListener(CLAIM_EVENT, onClaim);
    return () => window.removeEventListener(CLAIM_EVENT, onClaim);
  }, [path]);
  const openId = picked ?? paper?.selected ?? paper?.claims[0]?.id;
  const html = loaded && "html" in loaded ? loaded.html : "";
  // A new beat scrolls the open claim into view once the file has that highlight.
  useEffect(() => {
    if (!html || !openId) return;
    viewer.current?.reveal(openId);
  }, [openId, html]);

  async function writePaper(html: string) {
    if (!core) return;
    const base = htmlRef.current;
    const saved = await core.call("artefacts/write", { path, html, base });
    htmlRef.current = saved.html;
    setLoaded((current) => (current && "entry" in current ? { ...current, html: saved.html } : current));
  }

  // A highlight becomes a claim on this paper. Any other file stays read-only.
  async function onAnnotate(op: AnnotationOp) {
    const current = htmlRef.current;
    const stored = readPaper(current);
    if (!stored) return;
    const words = stored.paragraphs.join("\n");
    if (op.type === "add" && op.annotation.kind === "highlight") {
      const claim = claimFromHighlight(op.annotation.id, op.annotation.quote, words);
      await writePaper(
        paperHtml(stored.title, stored.paragraphs, [...stored.claims, claim], claim.id, pdfOf(stored)),
      );
      setPicked(claim.id);
      return;
    }
    if (op.type === "remove") {
      const claims = stored.claims.filter((claim) => claim.id !== op.id);
      await writePaper(paperHtml(stored.title, stored.paragraphs, claims, stored.selected, pdfOf(stored)));
    }
  }

  async function onLab(id: string, action: LabAction, note: string) {
    const stored = readPaper(htmlRef.current);
    if (!stored) return;
    const claims = stored.claims.map((claim) => (claim.id === id ? applyLab(claim, action, note) : claim));
    await writePaper(paperHtml(stored.title, stored.paragraphs, claims, id, pdfOf(stored)));
    setPicked(id);
  }

  if (!loaded) return null;
  if ("error" in loaded)
    return <Empty icon="artefact" title="Can't open this artefact" hint={loaded.error} />;
  const claim = paper?.claims.find((item) => item.id === openId);
  return (
    <div className="artefact-panel" data-own-zoom data-quote-source={loaded.entry.title}>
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
      {paper ? (
        <ClaimBar
          claim={claim}
          onLab={(id, action, note) => void onLab(id, action, note)}
          onCite={(item) => window.dispatchEvent(new CustomEvent(CITE_EVENT, { detail: citeClaim(item) }))}
        />
      ) : null}
      {paper?.pdf ? (
        <Suspense fallback={null}>
          <PaperPdf core={core} path={paper.pdf} claims={paper.claims} selected={openId} onPick={setPicked} />
        </Suspense>
      ) : (
        <AnnotationBarContext value={[paper ? barOpen : false, setBarOpen]}>
          <ArtefactViewer
            ref={viewer}
            html={loaded.html}
            title={loaded.entry.title}
            host={lilacHost}
            mode={placement === "central" ? "full" : "compact"}
            readingFont={readingFont}
            aiHighlights={aiPassages}
            showAi={seeAi}
            onAnnotate={paper ? (op) => void onAnnotate(op) : undefined}
            onSelect={setPicked}
          />
        </AnnotationBarContext>
      )}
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
