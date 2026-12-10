/**
 * A paper the person sent, as its PDF: pages drawn by pdf.js, each claim's sentence found in its page's
 * text and lit in the claim's tone, the way the demo lights A-Lab. A new open claim scrolls its passage
 * into view and its highlight fades in. A click on a highlight opens that claim for Accept, Overrule, Pin.
 */

import { animate, motion, useReducedMotion } from "motion/react";
import * as pdfjs from "pdfjs-dist";
import PdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?worker&inline";
import { type CSSProperties, memo, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { Core } from "../core";
import { findPassage, type Rect, segmentRects, type TextItem } from "../demo/anchors";
import type { Claim, LabAction } from "./model";
import { claimTone, TONE_COLOR } from "./paper";

const PAGE_GAP = 18;

type Loaded = {
  doc: pdfjs.PDFDocumentProxy;
  sizes: [number, number][];
  transforms: number[][];
  text: TextItem[][];
};

function decode(base64: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let at = 0; at < binary.length; at++) bytes[at] = binary.charCodeAt(at);
  return bytes;
}

function usePdf(core: Core | undefined, path: string) {
  const [loaded, setLoaded] = useState<Loaded>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!core) return;
    const worker = pdfjs.PDFWorker.create({ port: new PdfWorker() });
    let task: pdfjs.PDFDocumentLoadingTask | undefined;
    let cancelled = false;
    void core
      .call("files/read", { path })
      .then(async (file) => {
        if (!file.base64) throw new Error("The PDF is too large to open here.");
        task = pdfjs.getDocument({ data: decode(file.base64), worker });
        const doc = await task.promise;
        const pages = await Promise.all(
          Array.from({ length: doc.numPages }, (_, index) => doc.getPage(index + 1)),
        );
        const text = await Promise.all(
          pages.map(async (page) =>
            (await page.getTextContent()).items.flatMap((item) => ("str" in item ? [item] : [])),
          ),
        );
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
      .catch(
        (reason: unknown) =>
          !cancelled && setError(reason instanceof Error ? reason.message : String(reason)),
      );
    return () => {
      cancelled = true;
      void (task ? task.destroy() : Promise.resolve()).then(() => worker.destroy());
    };
  }, [core, path]);
  return { loaded, error };
}

type Placed = { page: number; rects: Rect[] };

/** Where a claim's sentence sits: on its own page first, then anywhere. */
function place(loaded: Loaded, claim: Claim): Placed | undefined {
  const order = [claim.page ?? 1, ...loaded.text.map((_, index) => index + 1)];
  for (const page of new Set(order)) {
    const items = loaded.text[page - 1];
    const segments = items && findPassage(items, claim.excerpt);
    if (segments?.length)
      return { page, rects: segmentRects(items, segments, loaded.transforms[page - 1], 1) };
  }
  return undefined;
}

const MARK: Record<LabAction, string> = { accept: "Accepted", overrule: "Overruled", pin: "Pinned" };

export function PaperPdf({
  core,
  path,
  claims,
  selected,
  onPick,
  children,
}: {
  core?: Core;
  path: string;
  claims: Claim[];
  selected?: string;
  onPick: (id: string) => void;
  children?: ReactNode;
}) {
  const { loaded, error } = usePdf(core, path);
  const scroller = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [page, setPage] = useState(1);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth - 48));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const widest = loaded ? Math.max(...loaded.sizes.map(([w]) => w)) : 1;
  const scale = width > 0 ? width / widest : 0;
  const tops = useMemo(() => {
    let top = 0;
    return (loaded?.sizes ?? []).map(([, height]) => {
      const at = top;
      top += height * scale + PAGE_GAP;
      return at;
    });
  }, [loaded, scale]);

  const placed = useMemo(() => {
    const found = new Map<string, Placed>();
    if (!loaded) return found;
    for (const claim of claims) {
      const spot = place(loaded, claim);
      if (spot) found.set(claim.id, spot);
    }
    return found;
  }, [loaded, claims]);

  // The open claim's passage comes to a third of the way down. A long jump fades through.
  const target = selected ? placed.get(selected) : undefined;
  const targetTop = target && scale ? tops[target.page - 1] + target.rects[0].y * scale : undefined;
  useEffect(() => {
    const element = scroller.current;
    if (!element || targetTop === undefined) return;
    const to = Math.max(0, targetTop + 12 - element.clientHeight * 0.32);
    const motionOk = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!motionOk || Math.abs(element.scrollTop - to) < 4) {
      element.scrollTop = to;
      return;
    }
    if (Math.abs(element.scrollTop - to) > element.clientHeight * 2) {
      const out = animate(element, { opacity: 0.15 }, { duration: 0.16 });
      let back: ReturnType<typeof animate> | undefined;
      void out.then(() => {
        element.scrollTop = to;
        back = animate(element, { opacity: 1 }, { duration: 0.28 });
      });
      return () => {
        out.stop();
        back?.stop();
        element.style.opacity = "1";
      };
    }
    const controls = animate(element.scrollTop, to, {
      duration: 0.7,
      ease: [0.33, 1, 0.68, 1],
      onUpdate: (value) => {
        element.scrollTop = value;
      },
    });
    return () => controls.stop();
  }, [targetTop]);

  const onScroll = () => {
    const element = scroller.current;
    if (!element || !tops.length) return;
    const middle = element.scrollTop + element.clientHeight / 3;
    setPage(Math.max(1, tops.findLastIndex((top) => top <= middle) + 1));
  };

  const missing = loaded ? claims.filter((claim) => !placed.has(claim.id)) : [];
  return (
    <div className="paper-pdf">
      <span className="paper-pdf-count">
        {loaded ? `${page} / ${loaded.sizes.length}` : error ? "Could not load" : "Loading…"}
      </span>
      <div className="paper-pdf-scroll" ref={scroller} onScroll={onScroll} data-pdf-pane>
        {error ? <p className="paper-pdf-error">Could not open the PDF: {error}</p> : null}
        {missing.length ? (
          <p className="paper-pdf-note">
            {missing.map((claim) => claim.id.toUpperCase()).join(", ")} could not be placed on the page.
          </p>
        ) : null}
        {loaded && scale
          ? loaded.sizes.map(([w, h], index) => {
              const number = index + 1;
              return (
                <Page
                  key={number}
                  doc={loaded.doc}
                  number={number}
                  width={w * scale}
                  height={h * scale}
                  scale={scale}
                >
                  {claims.map((claim) => {
                    const spot = placed.get(claim.id);
                    return spot?.page === number ? (
                      <Passage
                        key={claim.id}
                        claim={claim}
                        rects={spot.rects}
                        scale={scale}
                        current={claim.id === selected}
                        onPick={onPick}
                      />
                    ) : null;
                  })}
                </Page>
              );
            })
          : null}
      </div>
      {children}
    </div>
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
  children: ReactNode;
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
    <div className="paper-pdf-page" ref={box} style={{ width, height }} data-page={number}>
      <canvas ref={canvas} style={{ width, height }} />
      {children}
    </div>
  );
});

/** One claim's sentence: the lit lines, a tag that names the claim, and a button over it. */
function Passage({
  claim,
  rects,
  scale,
  current,
  onPick,
}: {
  claim: Claim;
  rects: Rect[];
  scale: number;
  current: boolean;
  onPick: (id: string) => void;
}) {
  const reduced = useReducedMotion();
  const box = rects.reduce(
    (acc, rect) => ({
      x: Math.min(acc.x, rect.x),
      y: Math.min(acc.y, rect.y),
      r: Math.max(acc.r, rect.x + rect.w),
      b: Math.max(acc.b, rect.y + rect.h),
    }),
    { x: Number.POSITIVE_INFINITY, y: Number.POSITIVE_INFINITY, r: 0, b: 0 },
  );
  const tone = { "--tone": TONE_COLOR[claimTone(claim)] } as CSSProperties;
  const first = rects[0];
  const name = claim.id.toUpperCase();
  return (
    <div className={`paper-pdf-claim${current ? " is-current" : ""}`} style={tone} data-claim={claim.id}>
      {rects.map((rect, index) => (
        <motion.span
          key={`${rect.x}-${rect.y}`}
          className="paper-pdf-line"
          style={{
            left: rect.x * scale - 2,
            top: rect.y * scale,
            width: rect.w * scale + 4,
            height: rect.h * scale,
          }}
          initial={reduced ? false : { scaleX: 0, opacity: 0.4 }}
          animate={{ scaleX: 1, opacity: 1 }}
          transition={{ duration: 0.28, delay: index * 0.18, ease: [0.25, 0.8, 0.3, 1] }}
        />
      ))}
      <motion.span
        className="paper-pdf-tag"
        data-lab={claim.lab?.action}
        title={claim.lab ? `${name} · ${MARK[claim.lab.action]}` : name}
        style={{ top: first.y * scale + (first.h * scale) / 2 }}
        initial={reduced ? false : { opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3 }}
      >
        {name}
      </motion.span>
      <button
        type="button"
        className="paper-pdf-pick"
        style={{
          left: box.x * scale,
          top: box.y * scale,
          width: (box.r - box.x) * scale,
          height: (box.b - box.y) * scale,
        }}
        aria-label={`${name}: ${claim.text}`}
        onClick={() => onPick(claim.id)}
      />
    </div>
  );
}
