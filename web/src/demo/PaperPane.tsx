/**
 * The paper as published: the 2023 PDF drawn by pdf.js, page by page. Passages the reply reads are found in
 * each page's text and drawn over the canvas as highlights. The pane follows the reply: when a new point is
 * made, it scrolls to that passage.
 */

import { animate, motion } from "motion/react";
import * as pdfjs from "pdfjs-dist";
import PdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?worker&inline";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { PAPER, PAPER_URL, PASSAGES, type Tone } from "./a-lab/paper";
import { LIT, POINTS } from "./a-lab/script";
import { findPassage, type Rect, segmentRects, type TextItem } from "./anchors";
import { enterFrom, useCue, useLatest } from "./clock";

const PAGE_WIDTH = 595;
const PAGE_GAP = 18;

type Loaded = {
  doc: pdfjs.PDFDocumentProxy;
  sizes: [number, number][];
  transforms: number[][];
  text: Map<number, TextItem[]>;
};

function usePdf() {
  const [loaded, setLoaded] = useState<Loaded>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    const worker = pdfjs.PDFWorker.create({ port: new PdfWorker() });
    let task: pdfjs.PDFDocumentLoadingTask | undefined;
    let cancelled = false;
    void fetch(PAPER_URL)
      .then((response) => {
        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
        return response.arrayBuffer();
      })
      .then(async (bytes) => {
        task = pdfjs.getDocument({ data: new Uint8Array(bytes), worker });
        const doc = await task.promise;
        const pages = await Promise.all(
          Array.from({ length: doc.numPages }, (_, index) => doc.getPage(index + 1)),
        );
        const text = new Map<number, TextItem[]>();
        for (const number of new Set(PASSAGES.map((item) => item.page))) {
          const content = await pages[number - 1].getTextContent();
          text.set(
            number,
            content.items.flatMap((item) => ("str" in item ? [item] : [])),
          );
        }
        if (cancelled) return;
        setLoaded({
          doc,
          text,
          sizes: pages.map((page) => {
            const { width, height } = page.getViewport({ scale: 1 });
            return [width, height];
          }),
          transforms: pages.map((page) => page.getViewport({ scale: 1 }).transform),
        });
      })
      .catch((reason: unknown) => !cancelled && setError(String(reason)));
    return () => {
      cancelled = true;
      void (task ? task.destroy() : Promise.resolve()).then(() => worker.destroy());
    };
  }, []);
  return { loaded, error };
}

/** Each passage's line rects, in px at scale 1 of its page. */
function passageRects(loaded: Loaded | undefined) {
  const rects = new Map<string, { page: number; rects: Rect[] }>();
  if (!loaded) return rects;
  for (const passage of PASSAGES) {
    const items = loaded.text.get(passage.page);
    if (!items) continue;
    const segments = findPassage(items, passage.text);
    if (!segments) continue;
    const transform = loaded.transforms[passage.page - 1];
    rects.set(passage.id, { page: passage.page, rects: segmentRects(items, segments, transform, 1) });
  }
  return rects;
}

export function PaperPane({ flash }: { flash?: { passage: string; nonce: number } }) {
  const { loaded, error } = usePdf();
  const scroller = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [page, setPage] = useState(1);
  const rects = useMemo(() => passageRects(loaded), [loaded]);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth - 48));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const scale = width > 0 ? width / PAGE_WIDTH : 0;
  const tops = useMemo(() => {
    let top = 0;
    return (loaded?.sizes ?? []).map(([, height]) => {
      const at = top;
      top += height * scale + PAGE_GAP;
      return at;
    });
  }, [loaded, scale]);

  const point = useLatest(POINTS);
  const focus = flash?.passage ?? point?.passage;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new flash of the same passage scrolls again
  useEffect(() => {
    const element = scroller.current;
    const found = focus ? rects.get(focus) : undefined;
    if (!element || !found || !scale) return;
    const first = found.rects[0];
    const target = Math.max(0, tops[found.page - 1] + first.y * scale + 24 - element.clientHeight * 0.32);
    const motionOk = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!motionOk || Math.abs(element.scrollTop - target) < 4) {
      element.scrollTop = target;
      return;
    }
    // A jump of more than two screens fades through instead of racing past the pages in between.
    if (Math.abs(element.scrollTop - target) > element.clientHeight * 2) {
      const out = animate(element, { opacity: 0.15 }, { duration: 0.16 });
      let back: ReturnType<typeof animate> | undefined;
      void out.then(() => {
        element.scrollTop = target;
        back = animate(element, { opacity: 1 }, { duration: 0.28 });
      });
      return () => {
        out.stop();
        back?.stop();
        element.style.opacity = "1";
      };
    }
    const controls = animate(element.scrollTop, target, {
      duration: 0.7,
      ease: [0.33, 1, 0.68, 1],
      onUpdate: (value) => {
        element.scrollTop = value;
      },
    });
    return () => controls.stop();
  }, [focus, rects, scale, tops, flash?.nonce]);

  const onScroll = () => {
    const element = scroller.current;
    if (!element || !tops.length) return;
    const middle = element.scrollTop + element.clientHeight / 3;
    const index = tops.findLastIndex((top) => top <= middle);
    setPage(Math.max(1, index + 1));
  };

  return (
    <section className="bb-paper" aria-label="Paper">
      <header className="bb-paper-head">
        <div className="bb-paper-title">
          <h2>{PAPER.title}</h2>
          <p>
            {PAPER.venue.split(" ")[0]} {PAPER.year} · {PAPER.license}
          </p>
        </div>
        <span className="bb-page-count">
          {loaded ? `${page} / ${loaded.sizes.length}` : error ? "Could not load" : "Loading…"}
        </span>
      </header>
      <div className="bb-paper-scroll" ref={scroller} onScroll={onScroll} data-pdf-pane>
        {error ? <p className="bb-paper-error">Could not open the PDF: {error}</p> : null}
        {loaded && scale
          ? loaded.sizes
              .map(([w, h], index) => ({ number: index + 1, w, h }))
              .map(({ number, w, h }) => (
                <Page
                  key={number}
                  doc={loaded.doc}
                  number={number}
                  width={w * scale}
                  height={h * scale}
                  scale={scale}
                >
                  {PASSAGES.filter((item) => item.page === number).map((item) => {
                    const found = rects.get(item.id);
                    return found ? (
                      <Passage
                        key={item.id}
                        id={item.id}
                        rects={found.rects}
                        scale={scale}
                        current={focus === item.id}
                        flashed={flash?.passage === item.id ? flash.nonce : undefined}
                      />
                    ) : null;
                  })}
                </Page>
              ))
          : null}
      </div>
    </section>
  );
}

const Page = memo(function Page({
  doc,
  number,
  width,
  height,
  scale,
  children,
}: {
  doc: pdfjs.PDFDocumentProxy;
  number: number;
  width: number;
  height: number;
  scale: number;
  children: React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(number <= 2);

  useEffect(() => {
    const target = box.current;
    if (!target) return;
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && setNear(true), {
      rootMargin: "1400px 0px",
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
      const viewport = page.getViewport({ scale: scale * Math.min(2, window.devicePixelRatio || 1) });
      element.width = viewport.width;
      element.height = viewport.height;
      render = page.render({ canvas: element, viewport });
      render.promise.catch(() => {});
    });
    return () => {
      cancelled = true;
      render?.cancel();
    };
  }, [doc, number, near, scale]);

  return (
    <div className="bb-page" ref={box} style={{ width, height }} data-page={number}>
      <canvas ref={canvas} style={{ width, height }} />
      {children}
    </div>
  );
});

/** A passage: an invisible anchor always, and a highlight once the reply has read it. */
function Passage({
  id,
  rects,
  scale,
  current,
  flashed,
}: {
  id: string;
  rects: Rect[];
  scale: number;
  current: boolean;
  flashed?: number;
}) {
  const lit = LIT.filter((item) => item.passage === id);
  const box = rects.reduce(
    (acc, rect) => ({
      x: Math.min(acc.x, rect.x),
      y: Math.min(acc.y, rect.y),
      r: Math.max(acc.r, rect.x + rect.w),
      b: Math.max(acc.b, rect.y + rect.h),
    }),
    { x: Number.POSITIVE_INFINITY, y: Number.POSITIVE_INFINITY, r: 0, b: 0 },
  );
  return (
    <>
      <div
        className="bb-anchor"
        data-passage={id}
        style={{
          left: box.x * scale,
          top: box.y * scale,
          width: (box.r - box.x) * scale,
          height: (box.b - box.y) * scale,
        }}
      />
      {lit.map((item) => (
        <Highlight key={`${item.state}-${item.at}`} {...item} rects={rects} scale={scale} current={current} />
      ))}
      {flashed !== undefined && !lit.length ? (
        <Highlight
          key={flashed}
          passage={id}
          tone="evidence"
          state={-1}
          at={0}
          rects={rects}
          scale={scale}
          current
        />
      ) : null}
    </>
  );
}

function Highlight({
  tone,
  state,
  at,
  rects,
  scale,
  current,
}: {
  passage: string;
  tone: Tone;
  state: number;
  at: number;
  rects: Rect[];
  scale: number;
  current: boolean;
}) {
  const scripted = useCue(Math.max(0, state), at);
  // A flash from the library is not on the script: it always draws in.
  const cue = state < 0 ? "live" : scripted;
  if (cue === "hidden") return null;
  return (
    <div className={`bb-highlight tone-${tone}${current ? " is-current" : ""}`}>
      {rects.map((rect, index) => (
        <motion.span
          key={`${rect.x}-${rect.y}`}
          className="bb-highlight-line"
          style={{
            left: rect.x * scale - 2,
            top: rect.y * scale,
            width: rect.w * scale + 4,
            height: rect.h * scale,
          }}
          initial={enterFrom(cue, { scaleX: 0, opacity: 0.4 })}
          animate={{ scaleX: 1, opacity: 1 }}
          transition={{ duration: 0.28, delay: index * 0.22, ease: [0.25, 0.8, 0.3, 1] }}
        />
      ))}
    </div>
  );
}
