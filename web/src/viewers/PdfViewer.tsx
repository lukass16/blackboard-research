import * as pdfjs from "pdfjs-dist";
// Inlined as a blob worker, so it also loads when Electron serves the app from file://.
import PdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?worker&inline";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { PaneControls } from "../shell/pane-slot";

const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const clampZoom = (value: number) => Math.min(3, Math.max(0.5, value));

/** Cmd/Ctrl with + − 0: the zoom factor it asks for (0 resets), or undefined for any other key. */
export function zoomKey(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey">): number | undefined {
  if (!event.ctrlKey && !event.metaKey) return undefined;
  if (event.key === "=" || event.key === "+") return 1.1;
  if (event.key === "-") return 1 / 1.1;
  if (event.key === "0") return 0;
}

/** Page-by-page PDF reader: scroll through pages, zoom in and out. Pages render when they near the screen. */
export function PdfViewer({ bytes }: { bytes: Uint8Array }) {
  const [doc, setDoc] = useState<pdfjs.PDFDocumentProxy>();
  // Each page's size at 100% zoom, so the scroll area has its full height before anything renders.
  const [sizes, setSizes] = useState<Array<[number, number]>>([]);
  const [zoom, setZoom] = useState(1.25);
  const [error, setError] = useState<string>();
  const pages = useRef<HTMLDivElement>(null);
  // The point that stays under the pointer while the zoom changes, applied once the pages have resized.
  const anchor = useRef<{ x: number; y: number; ratio: number }>(undefined);
  const latestZoom = useRef(zoom);
  latestZoom.current = zoom;

  /** Zoom to `next`, keeping the page point at (x, y) in the pages box where it is; the centre by default. */
  function zoomAt(next: number, x?: number, y?: number) {
    const box = pages.current;
    const target = clampZoom(next);
    if (!box || target === latestZoom.current) return;
    anchor.current = {
      x: x ?? box.clientWidth / 2,
      y: y ?? box.clientHeight / 2,
      ratio: target / latestZoom.current,
    };
    setZoom(target);
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new zoom is the trigger; the pages have just resized
  useLayoutEffect(() => {
    const box = pages.current;
    const held = anchor.current;
    if (!box || !held) return;
    anchor.current = undefined;
    box.scrollLeft = (box.scrollLeft + held.x) * held.ratio - held.x;
    box.scrollTop = (box.scrollTop + held.y) * held.ratio - held.y;
  }, [zoom]);

  // Ctrl or Cmd with the wheel zooms at the pointer; a trackpad pinch arrives the same way. With + − 0 it
  // zooms while the pointer is over these pages. Native listeners, so the page as a whole never zooms.
  // biome-ignore lint/correctness/useExhaustiveDependencies: zoomAt reads the latest zoom through a ref
  useEffect(() => {
    const box = pages.current;
    if (!box) return;
    let pointer: { x: number; y: number } | undefined;
    const onMove = (event: PointerEvent) => {
      const rect = box.getBoundingClientRect();
      pointer = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = box.getBoundingClientRect();
      zoomAt(
        latestZoom.current * Math.exp(-event.deltaY / 200),
        event.clientX - rect.left,
        event.clientY - rect.top,
      );
    };
    const onKey = (event: KeyboardEvent) => {
      const factor = zoomKey(event);
      if (factor === undefined || !box.matches(":hover")) return;
      event.preventDefault();
      zoomAt(factor === 0 ? 1 : latestZoom.current * factor, pointer?.x, pointer?.y);
    };
    box.addEventListener("pointermove", onMove);
    box.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey);
    return () => {
      box.removeEventListener("pointermove", onMove);
      box.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
    };
  }, [doc]);

  useEffect(() => {
    // One worker per document, so closing a tab never tears down another's. pdf.js takes ownership
    // of the buffer it is given, so it gets a copy.
    const worker = pdfjs.PDFWorker.create({ port: new PdfWorker() });
    const task = pdfjs.getDocument({ data: bytes.slice(), worker });
    let cancelled = false;
    task.promise
      .then(async (loaded) => {
        const pages = await Promise.all(
          Array.from({ length: loaded.numPages }, (_, index) => loaded.getPage(index + 1)),
        );
        if (cancelled) return;
        setSizes(
          pages.map((page) => {
            const { width, height } = page.getViewport({ scale: 1 });
            return [width, height];
          }),
        );
        setDoc(loaded);
      })
      .catch((reason: unknown) => !cancelled && setError(String(reason)));
    return () => {
      cancelled = true;
      void task.destroy().then(() => worker.destroy());
    };
  }, [bytes]);

  if (error) return <p className="document-empty">Could not open this PDF: {error}</p>;
  // The header's − and +: the next step down or up from wherever pinching left the zoom.
  const step = (direction: number) => {
    const next =
      direction > 0
        ? ZOOM_STEPS.find((value) => value > zoom + 0.001)
        : ZOOM_STEPS.findLast((value) => value < zoom - 0.001);
    if (next) zoomAt(next);
  };

  return (
    <div className="pdf-viewer" data-own-zoom>
      <PaneControls>
        <span>{doc ? `${doc.numPages} page${doc.numPages === 1 ? "" : "s"}` : "Loading…"}</span>
        <button type="button" aria-label="Zoom out" onClick={() => step(-1)}>
          −
        </button>
        <span className="pdf-zoom">{Math.round(zoom * 100)}%</span>
        <button type="button" aria-label="Zoom in" onClick={() => step(1)}>
          +
        </button>
      </PaneControls>
      <div className="pdf-pages" ref={pages}>
        {doc
          ? sizes.map(([width, height], index) => {
              const number = index + 1;
              return (
                <PdfPage
                  key={number}
                  doc={doc}
                  number={number}
                  width={width * zoom}
                  height={height * zoom}
                  zoom={zoom}
                />
              );
            })
          : null}
      </div>
    </div>
  );
}

/** One page on a canvas, drawn only while it is near the viewport. */
function PdfPage({
  doc,
  number,
  width,
  height,
  zoom,
}: {
  doc: pdfjs.PDFDocumentProxy;
  number: number;
  width: number;
  height: number;
  zoom: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    const target = box.current;
    if (!target) return;
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), {
      rootMargin: "800px 0px",
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = canvas.current;
    if (!near || !element) return;
    let render: pdfjs.RenderTask | undefined;
    let cancelled = false;
    void doc.getPage(number).then((page) => {
      if (cancelled) return;
      // Render at device resolution so text stays sharp on high-DPI screens.
      const viewport = page.getViewport({ scale: zoom * window.devicePixelRatio });
      element.width = viewport.width;
      element.height = viewport.height;
      render = page.render({ canvas: element, viewport });
      render.promise.catch(() => {});
    });
    return () => {
      cancelled = true;
      render?.cancel();
    };
  }, [doc, number, near, zoom]);

  return (
    <div className="pdf-page" ref={box} style={{ width, height }}>
      {near ? <canvas ref={canvas} style={{ width, height }} /> : null}
    </div>
  );
}
