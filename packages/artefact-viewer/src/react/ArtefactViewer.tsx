import { type Ref, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import {
  type AiPassage,
  type AnnotationOp,
  type ArtefactHost,
  baseStyle,
  cleanOptions,
  DEFAULT_OPTIONS,
  frameCsp,
  frameDocument,
  type HostMessage,
  isExternalLink,
  libsUsed,
  type Mode,
  readAnnotations,
  readFrameMessage,
  runtimeScript,
  stripAnnotations,
  TOOLS,
  type Tool,
  type ToolOptions,
} from "../core/index.js";
import { AnnotationBarToggle, useAnnotationBar } from "./bar-state.js";
import { VIEWER_CSS } from "./styles.js";
import { Toolbar } from "./Toolbar.js";

// Stable, so a read-only viewer does not resend its config on every render.
const NO_TOOLS: Tool[] = [];
const NO_PASSAGES: AiPassage[] = [];

/** What a host can ask of the frame: scroll to a mark, or to a heading by its place in `readOutline`. */
export type ArtefactViewerHandle = { reveal(id: string): void; goTo(heading: number): void };

export type ArtefactViewerProps = {
  /** The whole file, annotation block included. The viewer shows its marks and never edits `html` itself. */
  html: string;
  title: string;
  host: ArtefactHost;
  mode: Mode;
  /** Called with each edit. Without it the viewer is read-only: marks show, no tools. */
  onAnnotate?: (op: AnnotationOp) => void;
  /** A click on a highlight. The host uses it to know which mark the header actions apply to. */
  onSelect?: (id: string) => void;
  /** Ids of marks whose place on the page was not found (the text or element changed). */
  onDetached?: (ids: string[]) => void;
  /** Where the bar's toggle lives. `host`: the host renders an `AnnotationBarToggle` in its own header. */
  toggle?: "inline" | "host";
  /** AI-written passages to shade, each with its likelihood (0 to 1). Matched by text, so they need no markup. */
  aiHighlights?: AiPassage[];
  /** Whether those passages are shaded. Flip it at any time: the artefact does not reload. */
  showAi?: boolean;
  /** Reading font for artefacts that set none: a CSS font-family, plus the host's `@font-face` rules for it. */
  readingFont?: { font?: string; fontFaces?: string };
  ref?: Ref<ArtefactViewerHandle>;
};

/**
 * One artefact in a locked-down frame that fills its parent, with a thin bar above it for annotating it. Folding the bar gives
 * its height back to the page. The bar is the same in both modes; `compact` only drops its labels. `allow-scripts`
 * without `allow-same-origin` gives the frame an opaque origin, cut off from the host page. The frame's
 * policy blocks every network request, and a clicked link opens through `host.openLink`.
 */
export function ArtefactViewer({
  html,
  title,
  host,
  mode,
  onAnnotate,
  onSelect,
  onDetached,
  toggle = "inline",
  readingFont,
  aiHighlights,
  showAi = false,
  ref,
}: ArtefactViewerProps) {
  const { font, fontFaces } = readingFont ?? {};
  const frame = useRef<HTMLIFrameElement>(null);
  const [doc, setDoc] = useState<string>();
  const [picked, setPicked] = useState<Tool | "">("");
  const [barOpen] = useAnnotationBar();
  const [options, setOptions] = useState<ToolOptions>(DEFAULT_OPTIONS);

  // The frame runs the file without its marks, so saving a mark never reloads it.
  const bare = useMemo(() => stripAnnotations(html), [html]);
  const items = useMemo(() => readAnnotations(html), [html]);
  const editable = onAnnotate !== undefined;
  const tools = editable ? TOOLS : NO_TOOLS;
  // A folded bar puts the tool down, so the page reads normally.
  const tool = editable && barOpen ? picked : "";

  useEffect(() => {
    let live = true;
    void host.loadLibs(libsUsed(bare)).then((libs) => {
      const parts = { csp: frameCsp(), base: baseStyle({ font, fontFaces }), runtime: runtimeScript() };
      if (live) setDoc(frameDocument(bare, parts, libs));
    });
    return () => {
      live = false;
    };
  }, [bare, host, font, fontFaces]);

  const send = (message: HostMessage) =>
    frame.current?.contentWindow?.postMessage({ lilacAnnot: message }, "*");
  const config: HostMessage = {
    type: "config",
    tool,
    tools,
    editable,
    items,
    options: cleanOptions(options),
  };
  // Hidden passages are an empty list, so the frame has nothing to paint.
  const ai: HostMessage = { type: "ai", passages: showAi ? (aiHighlights ?? NO_PASSAGES) : NO_PASSAGES };
  const latest = useRef({ config, ai, onAnnotate, onSelect, onDetached, host, send });
  latest.current = { config, ai, onAnnotate, onSelect, onDetached, host, send };

  // The frame needs the marks and the active tool whenever either changes, and once it is ready.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the config's own parts are the triggers
  useEffect(() => send(config), [tool, tools, editable, items, options, doc]);

  // Toggling or changing the passages repaints inside the frame; the document is not rebuilt.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the passages and the toggle are the triggers
  useEffect(() => send(ai), [aiHighlights, showAi, doc]);

  // This viewer's zoom: the frame asks (a pinch, Cmd/Ctrl with the wheel or + − 0) and gets the level back.
  const zoom = useRef(1);
  const zoomBy = (factor: number, x?: number, y?: number) => {
    zoom.current = factor === 0 ? 1 : Math.min(3, Math.max(0.5, zoom.current * factor));
    frame.current?.contentWindow?.postMessage({ lilacZoom: { zoom: zoom.current, x, y } }, "*");
  };
  const zoomByLatest = useRef(zoomBy);
  zoomByLatest.current = zoomBy;

  // The keys also zoom while the pointer is over the frame but the focus is outside it.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      const factor = { "=": 1.1, "+": 1.1, "-": 1 / 1.1, "0": 0 }[event.key];
      if (factor === undefined || !frame.current?.matches(":hover")) return;
      event.preventDefault();
      zoomByLatest.current(factor);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const now = latest.current;
      const ask = event.data?.lilacZoom;
      if (typeof ask?.factor === "number") zoomByLatest.current(ask.factor, ask.x, ask.y);
      const href = event.data?.lilacOpen;
      if (typeof href === "string" && isExternalLink(href)) now.host.openLink(href);
      const message = readFrameMessage(event.data);
      if (message?.type === "ready") {
        now.send(now.config);
        now.send(now.ai);
        // A rebuilt document starts at 100%; it keeps this viewer's zoom.
        frame.current?.contentWindow?.postMessage({ lilacZoom: { zoom: zoom.current } }, "*");
      } else if (message?.type === "op") now.onAnnotate?.(message.op);
      else if (message?.type === "select") now.onSelect?.(message.id);
      else if (message?.type === "detached") now.onDetached?.(message.ids);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useImperativeHandle(ref, () => ({
    reveal: (id) => latest.current.send({ type: "reveal", id }),
    goTo: (heading) => latest.current.send({ type: "goTo", heading }),
  }));

  return (
    <div className="av-root">
      <style>{VIEWER_CSS}</style>
      {editable && barOpen ? (
        <Toolbar mode={mode} tool={tool} options={options} onPick={setPicked} onOptions={setOptions} />
      ) : null}
      <iframe ref={frame} className="av-frame" title={title} sandbox="allow-scripts" srcDoc={doc} />
      {editable && !barOpen && toggle === "inline" ? <AnnotationBarToggle className="av-peek" /> : null}
    </div>
  );
}
