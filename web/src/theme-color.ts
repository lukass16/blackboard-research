/**
 * A stored palette hex is an identity, not a paint color. Each theme defines that
 * hue at its own lightness (`theme.css`). Anything outside the palette is painted as given.
 */
const TOKEN_BY_HEX: Record<string, string> = {
  // Default roster.
  "#e6e6e6": "var(--agent-neutral)",
  "#8eb4d4": "var(--agent-sky)",
  "#9cbe9a": "var(--agent-leaf)",
  "#d4a58a": "var(--agent-clay)",
  "#c4b0d4": "var(--agent-lilac)",
  // Preview stand-ins, the chrome hues.
  "#a89bcc": "var(--accent)",
  "#7f9fcf": "var(--blue)",
  "#8fb08f": "var(--sage)",
  "#d1b27a": "var(--amber)",
  // Project swatches saved by the desktop app.
  "#c9897b": "var(--project-clay)",
  "#c8a86b": "var(--project-gold)",
  "#97b08f": "var(--project-leaf)",
  "#82a8b0": "var(--project-teal)",
  "#9a9bc4": "var(--project-iris)",
  "#b895bd": "var(--project-mauve)",
};

/** Theme token for a palette hex, or the original color when it is not one of ours. */
export function themeColor(color: string): string {
  return TOKEN_BY_HEX[color.trim().toLowerCase()] ?? color;
}
