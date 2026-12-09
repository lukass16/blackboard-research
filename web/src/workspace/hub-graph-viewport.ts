import type { HubLayout } from "./hub-graph";

/** Visible rectangle in layout coordinates (same space as layoutHub nodes). */
export type ViewBox = { x: number; y: number; w: number; h: number };

/** What the pan and zoom math needs of a layout: its frame. The channel graph and the timeline both have one. */
export type Frame = Pick<HubLayout, "width" | "height">;

export const MIN_SCALE = 0.35;
export const MAX_SCALE = 3.5;

const FIT_PAD = 28;

/** Tight bounds around nodes and their captions, for fit-to-view. */
export function contentBounds(layout: HubLayout): { x: number; y: number; w: number; h: number } {
  let minX = layout.cx;
  let minY = layout.cy;
  let maxX = layout.cx;
  let maxY = layout.cy;
  for (const node of layout.nodes) {
    const hit = Math.max(node.r + 8, 14);
    minX = Math.min(minX, node.x - hit);
    maxX = Math.max(maxX, node.x + hit);
    minY = Math.min(minY, node.y - hit);
    maxY = Math.max(maxY, node.y + hit);
    // Captions can sit above the disc (a node at the top of the ring) or below it.
    if (node.lines.length > 0) {
      minY = Math.min(minY, node.ly - 12);
      maxY = Math.max(maxY, node.ly + Math.max(0, node.lines.length - 1) * 12 + 4);
    }
    if (node.lines.length > 0) {
      // Caption width from its longest line, at roughly 6.5 layout units per character.
      const labelWidth = Math.max(...node.lines.map((line) => line.text.length)) * 6.5;
      if (node.anchor === "start") {
        minX = Math.min(minX, node.lx);
        maxX = Math.max(maxX, node.lx + labelWidth);
      } else if (node.anchor === "end") {
        minX = Math.min(minX, node.lx - labelWidth);
        maxX = Math.max(maxX, node.lx);
      } else {
        minX = Math.min(minX, node.lx - labelWidth / 2);
        maxX = Math.max(maxX, node.lx + labelWidth / 2);
      }
    }
  }
  if (layout.nodes.length === 0) {
    return { x: 0, y: 0, w: layout.width, h: layout.height };
  }
  return {
    x: minX - FIT_PAD,
    y: minY - FIT_PAD,
    w: maxX - minX + FIT_PAD * 2,
    h: maxY - minY + FIT_PAD * 2,
  };
}

/** The tightest view that shows all content. Width grows when the content is taller than the layout's shape. */
export function fitViewBox(layout: HubLayout): ViewBox {
  const bounds = contentBounds(layout);
  const aspect = layout.height / layout.width;
  const w = Math.max(bounds.w, bounds.h / aspect);
  const h = w * aspect;
  return clampViewBox({ x: bounds.x + (bounds.w - w) / 2, y: bounds.y + (bounds.h - h) / 2, w, h }, layout);
}

/** Scale relative to showing the full layout at 1×. */
export function viewBoxScale(view: ViewBox, layout: HubLayout): number {
  return layout.width / view.w;
}

function clampViewBox(view: ViewBox, layout: Frame): ViewBox {
  const minW = layout.width / MAX_SCALE;
  const maxW = layout.width / MIN_SCALE;
  const w = Math.min(maxW, Math.max(minW, view.w));
  const h = w * (layout.height / layout.width);
  const x = view.x + (view.w - w) / 2;
  const y = view.y + (view.h - h) / 2;
  return { x, y, w, h };
}

/**
 * Zoom around a pointer position in the SVG element. `factor` > 1 zooms in.
 * `at` is normalized 0–1 within the rendered SVG box.
 */
export function zoomViewBoxAt(
  view: ViewBox,
  layout: Frame,
  at: { x: number; y: number },
  factor: number,
): ViewBox {
  if (factor <= 0 || !Number.isFinite(factor)) return view;
  const focusX = view.x + at.x * view.w;
  const focusY = view.y + at.y * view.h;
  const nextW = view.w / factor;
  const nextH = view.h / factor;
  const next: ViewBox = {
    x: focusX - at.x * nextW,
    y: focusY - at.y * nextH,
    w: nextW,
    h: nextH,
  };
  return clampViewBox(next, layout);
}

/** Drag pan: pixel delta on the SVG is converted with the current viewBox size. */
export function panViewBox(
  view: ViewBox,
  _layout: HubLayout,
  deltaPx: { x: number; y: number },
  svgSize: { w: number; h: number },
): ViewBox {
  if (svgSize.w <= 0 || svgSize.h <= 0) return view;
  return {
    ...view,
    x: view.x - (deltaPx.x / svgSize.w) * view.w,
    y: view.y - (deltaPx.y / svgSize.h) * view.h,
  };
}

/** Wheel delta → multiplicative zoom step (trackpad-friendly). */
export function wheelZoomFactor(deltaY: number): number {
  return Math.exp(-deltaY * 0.002);
}

export function viewBoxAttr(view: ViewBox): string {
  return `${view.x} ${view.y} ${view.w} ${view.h}`;
}
