import type { ITheme } from "@xterm/xterm";

/** xterm palette from `--terminal-*` tokens in theme.css (follows app light/dark). */
export function readTerminalTheme(root: HTMLElement = document.documentElement): ITheme {
  const css = getComputedStyle(root);
  const get = (name: string) => css.getPropertyValue(name).trim();
  return {
    background: get("--terminal-bg"),
    foreground: get("--terminal-fg"),
    cursor: get("--terminal-cursor"),
    cursorAccent: get("--terminal-bg"),
    selectionBackground: get("--terminal-selection"),
    black: get("--terminal-black"),
    red: get("--terminal-red"),
    green: get("--terminal-green"),
    yellow: get("--terminal-yellow"),
    blue: get("--terminal-blue"),
    magenta: get("--terminal-magenta"),
    cyan: get("--terminal-cyan"),
    white: get("--terminal-white"),
    brightBlack: get("--terminal-bright-black"),
    brightRed: get("--terminal-bright-red"),
    brightGreen: get("--terminal-bright-green"),
    brightYellow: get("--terminal-bright-yellow"),
    brightBlue: get("--terminal-bright-blue"),
    brightMagenta: get("--terminal-bright-magenta"),
    brightCyan: get("--terminal-bright-cyan"),
    brightWhite: get("--terminal-bright-white"),
  };
}
