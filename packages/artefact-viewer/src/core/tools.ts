// The annotation tools and the settings each one reads. Plain data, shared by the toolbar (host side)
// and the frame runtime, which receives it in every `config` message.
import { isColor } from "./annotations.js";

/** Put a text box on the page, draw freehand, highlight selected text, erase the marks you drag over. */
export type Tool = "text" | "draw" | "highlight" | "erase";

export const TOOLS: Tool[] = ["text", "draw", "highlight", "erase"];

/** The knobs. One color serves text, pen and highlight; each size applies to its own tool. All apply to the next mark made. */
export type ToolOptions = { color: string; penWidth: number; textSize: number };

/** Ranges are px. Pen and text sizes stay inside what stays legible on a page. */
export const OPTION_LIMITS = {
  penWidth: { min: 1, max: 12 },
  textSize: { min: 10, max: 48 },
} as const;

export const DEFAULT_OPTIONS: ToolOptions = { color: "#facc15", penWidth: 2, textSize: 14 };

/** The one-click sizes shown for the active tool, in px. */
export const PEN_WIDTHS = [1, 2, 4, 8];
export const TEXT_SIZES = [12, 16, 24, 36];

/** The standard colors: strong and saturated, not pastel. */
export const COLORS = ["#2563eb", "#ef4444", "#ec4899", "#facc15", "#22c55e"];

const clamp = (value: number, { min, max }: { min: number; max: number }) =>
  Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));

/** Options from an untrusted source made safe to use: a bad color or size falls back or clamps. */
export const cleanOptions = (options: Partial<ToolOptions>): ToolOptions => ({
  color: isColor(options.color) ? options.color : DEFAULT_OPTIONS.color,
  penWidth: clamp(options.penWidth ?? DEFAULT_OPTIONS.penWidth, OPTION_LIMITS.penWidth),
  textSize: clamp(options.textSize ?? DEFAULT_OPTIONS.textSize, OPTION_LIMITS.textSize),
});
