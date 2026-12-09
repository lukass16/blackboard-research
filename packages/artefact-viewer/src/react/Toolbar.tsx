import {
  COLORS,
  type Mode,
  PEN_WIDTHS,
  TEXT_SIZES,
  TOOLS,
  type Tool,
  type ToolOptions,
} from "../core/index.js";

/** Tool icons: 24px outlines, drawn thin so they sit quietly in the bar. */
const ICONS: Record<Tool, string> = {
  text: "M5 6V4h14v2M12 4v16M9 20h6",
  draw: "M3 17c4-8 6 4 9-3s5-6 9-5",
  highlight: "M4 20h6M14 4l6 6-8 8H8v-4z",
  erase: "M7 21h13M5 15l8-9 6 6-6 7H9z",
};
/** What each tool does: its accessible name and its instant hover tooltip (`data-tip`). */
const HINTS: Record<Tool, string> = {
  text: "Add text",
  draw: "Draw freehand",
  highlight: "Highlight text",
  erase: "Erase marks",
};
/** Names for the five standard colors, in `COLORS` order. */
const COLOR_NAMES = ["Blue", "Red", "Pink", "Yellow", "Green"];

export type ToolbarProps = {
  /** `compact` tightens the spacing for a narrow pane. Both modes show icons only, named on hover. */
  mode: Mode;
  tool: Tool | "";
  options: ToolOptions;
  onPick: (tool: Tool | "") => void;
  onOptions: (options: ToolOptions) => void;
};

const Icon = ({ path }: { path: string }) => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={path} />
  </svg>
);

/**
 * A quiet strip above the page: tools, the five colors, then a few sizes for the active tool. Everything
 * is one click. The color is shared by text, pen and highlight, and erase has none. The bar is shown or
 * hidden by `AnnotationBarToggle`; hidden, it takes no height at all.
 */
export function Toolbar({ mode, tool, options, onPick, onOptions }: ToolbarProps) {
  const set = (change: Partial<ToolOptions>) => onOptions({ ...options, ...change });
  return (
    <div className="av-bar" data-mode={mode} role="toolbar" aria-label="Annotate">
      <div className="av-group">
        {TOOLS.map((name) => (
          <button
            key={name}
            type="button"
            className="av-tool"
            aria-label={HINTS[name]}
            data-tip={HINTS[name]}
            aria-pressed={tool === name}
            onClick={() => onPick(tool === name ? "" : name)}
          >
            <Icon path={ICONS[name]} />
          </button>
        ))}
      </div>
      {tool !== "erase" ? (
        <div className="av-group">
          {COLORS.map((color, index) => (
            <button
              key={color}
              type="button"
              className="av-swatch"
              style={{ background: color }}
              aria-label={COLOR_NAMES[index] ?? color}
              data-tip={COLOR_NAMES[index] ?? color}
              aria-pressed={options.color === color}
              onClick={() => set({ color })}
            />
          ))}
        </div>
      ) : null}
      {tool === "draw" ? (
        <div className="av-group">
          {PEN_WIDTHS.map((penWidth) => (
            <button
              key={penWidth}
              type="button"
              className="av-step"
              aria-label={`Pen ${penWidth} px`}
              data-tip={`Pen ${penWidth} px`}
              aria-pressed={options.penWidth === penWidth}
              onClick={() => set({ penWidth })}
            >
              <i style={{ width: 2 + penWidth, height: 2 + penWidth }} />
            </button>
          ))}
        </div>
      ) : null}
      {tool === "text" ? (
        <div className="av-group">
          {TEXT_SIZES.map((textSize, step) => (
            <button
              key={textSize}
              type="button"
              className="av-step"
              aria-label={`Text ${textSize} px`}
              data-tip={`Text ${textSize} px`}
              aria-pressed={options.textSize === textSize}
              onClick={() => set({ textSize })}
            >
              <b style={{ fontSize: 10 + step * 2 }}>A</b>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
