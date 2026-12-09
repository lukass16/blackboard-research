// The viewer's own styles, rendered inline so the package needs no CSS import from its host. Colors are
// the host's theme variables, with fallbacks so the viewer also reads on a page that defines none.
export const VIEWER_CSS = `
.av-root { font-family: var(--font-ui, system-ui, -apple-system, "Segoe UI", sans-serif); position: relative; display: flex; flex: 1; flex-direction: column; min-height: 0; min-width: 0; }
.av-frame { flex: 1; width: 100%; min-height: 0; border: none; background: #fff; }
/* The bar shares the pane's color. Each group is a soft rounded capsule, so tonal shifts, not lines, separate them. */
.av-bar { box-sizing: border-box; position: relative; z-index: 3; display: flex; flex: none; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px; min-height: 38px; padding: 5px 10px; font-size: 11px; font-weight: 500; }
.av-bar[data-mode="compact"] { gap: 6px; padding: 5px 6px; min-height: 36px; }
.av-group { display: flex; flex: none; align-items: center; gap: 2px; padding: 3px; border-radius: 999px; background: color-mix(in srgb, var(--text, #888) 6%, transparent); }
.av-tool, .av-step { position: relative; display: flex; align-items: center; justify-content: center; min-width: 28px; height: 28px; padding: 0; font: inherit; border: none; border-radius: 999px; background: none; color: var(--muted, #666); cursor: pointer; transition: background 0.12s, color 0.12s; }
.av-tool:hover, .av-step:hover { color: var(--text, #111); background: color-mix(in srgb, var(--text, #888) 10%, transparent); }
.av-tool[aria-pressed="true"], .av-step[aria-pressed="true"] { color: var(--text, #111); background: color-mix(in srgb, var(--text, #888) 18%, transparent); }
.av-swatch { position: relative; flex: none; width: 16px; height: 16px; margin: 0 5px; padding: 0; border: none; border-radius: 50%; cursor: pointer; transition: transform 0.12s; }
.av-swatch:hover { transform: scale(1.15); }
.av-swatch[aria-pressed="true"] { box-shadow: 0 0 0 2px var(--bg, #fff), 0 0 0 3.5px var(--text, #111); }
.av-step i { border-radius: 50%; background: currentColor; }
.av-step b { font-weight: 600; line-height: 1; }
/* Instant hover label, in the glass the app's menus use. It sits under the control and never takes the pointer. */
[data-tip]::after { content: attr(data-tip); position: absolute; top: calc(100% + 8px); left: 50%; z-index: 10; padding: 4px 9px; border-radius: 8px; background: var(--glass, rgb(28 28 32 / 0.85)); color: var(--text, #111); backdrop-filter: var(--glass-blur, blur(16px)); box-shadow: var(--glass-edge, none), 0 6px 20px rgba(0, 0, 0, 0.3); font-size: 11px; font-weight: 500; white-space: nowrap; pointer-events: none; opacity: 0; transform: translate(-50%, -2px); transition: opacity 0.1s, transform 0.1s; }
[data-tip]:hover::after { opacity: 1; transform: translate(-50%, 0); }
.av-peek { position: absolute; top: 8px; right: 14px; display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: none; border-radius: 999px; background: var(--glass, color-mix(in srgb, var(--bg, #fff) 80%, transparent)); backdrop-filter: var(--glass-blur, none); color: var(--muted, #666); opacity: 0.6; cursor: pointer; }
.av-peek:hover { opacity: 1; color: var(--text, #111); }
.av-list, .av-outline { margin: 0; padding: 0; list-style: none; font-size: 13px; }
.av-list button, .av-outline button { display: block; width: 100%; padding: 6px 10px; border: none; border-radius: 10px; background: none; color: var(--text, #111); font: inherit; text-align: left; cursor: pointer; }
.av-list button:hover, .av-outline button:hover { background: var(--code, rgba(128, 128, 128, 0.15)); }
.av-list small { display: block; color: var(--muted, #666); }
.av-list .av-detached { opacity: 0.55; }
.av-empty { padding: 10px; color: var(--muted, #666); font-size: 13px; }
`;
