import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef } from "react";
import type { Core } from "../core";
import { registerTerminalPathLinks } from "./terminal-links";
import { readTerminalTheme } from "./terminal-theme";

// The core's shell for this window. It outlives the view (switching tabs unmounts it), so the view
// re-attaches by id and the core replays what the shell printed. Closing the tab ends it.
let sessionId: string | undefined;
const adopted = new Set<(id: string) => void>();

/** Point the terminal tab at a shell the core already started (a plan login, for example). */
export function adoptTerminal(id: string) {
  sessionId = id;
  for (const listener of adopted) listener(id);
}

function onAdoptTerminal(listener: (id: string) => void) {
  adopted.add(listener);
  return () => {
    adopted.delete(listener);
  };
}

export async function closeTerminal(core: Core | undefined) {
  const id = sessionId;
  sessionId = undefined;
  if (core && id) await core.call("terminal/close", { id });
}

/**
 * A shell in the project folder: xterm.js in the page, a pty in the core. With `shell`, it shows exactly
 * that shell (the home screen's Install and Log in) and leaves the Terminal tab's shell alone.
 */
export function TerminalView({
  core,
  onOpenFile,
  shell,
}: {
  core: Core | undefined;
  onOpenFile?: (path: string) => void;
  shell?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  // Read through a ref so a new callback each App render does not rebuild the terminal.
  const openFile = useRef(onOpenFile);
  openFile.current = onOpenFile;

  useEffect(() => {
    if (!core || !host.current) return;
    const term = new Terminal({
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--font-mono"),
      fontSize: 13,
      cursorBlink: true,
      cursorStyle: "bar",
      theme: readTerminalTheme(),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());
    if (openFile.current) registerTerminalPathLinks(term, (path) => openFile.current?.(path));
    term.open(host.current);
    fit.fit();

    // This view's shell id. The tab shares the module's; a pinned view keeps its own.
    let current = shell ?? sessionId;
    const remember = (id: string | undefined) => {
      current = id;
      if (!shell) sessionId = id;
    };
    let exited = false;
    let attached: string | undefined;
    const start = async (reset: boolean) => {
      exited = false;
      if (reset) term.reset();
      try {
        const { id, replay } = await core.call("terminal/open", {
          cols: term.cols,
          rows: term.rows,
          id: current,
        });
        remember(id);
        attached = id;
        term.write(replay);
      } catch (error) {
        // The shell could not start (say, the pty will not load). The rest of the app is unaffected.
        term.write(`\r\n${error instanceof Error ? error.message : error}\r\n`);
      }
    };
    void start(false);
    // A plan login may start the shell before this view is showing, or after the previous one ended.
    const offAdopt = shell
      ? () => {}
      : onAdoptTerminal((id) => {
          if (id === attached) return;
          current = id;
          void start(true);
        });

    const offOutput = core.on("terminal/output", ({ id, data }) => id === current && term.write(data));
    const offExit = core.on("terminal/exit", ({ id }) => {
      if (id !== current) return;
      remember(undefined);
      attached = undefined;
      exited = true;
      term.write("\r\n[shell ended. Press any key to start a new one.]\r\n");
    });
    // Keystrokes go to the shell; after it ends, the next key starts a fresh one.
    const onData = term.onData((data) => {
      if (exited) void start(false);
      else if (current) void core.call("terminal/write", { id: current, data }).catch(() => {});
    });
    // The pty must match the visible grid, or full-screen programs wrap wrongly.
    const onResize = term.onResize(({ cols, rows }) => {
      if (current) void core.call("terminal/resize", { id: current, cols, rows }).catch(() => {});
    });
    // Fit once per frame, however many resize callbacks fire.
    let fitFrame = 0;
    const resizeObserver = new ResizeObserver(() => {
      cancelAnimationFrame(fitFrame);
      fitFrame = requestAnimationFrame(() => fit.fit());
    });
    resizeObserver.observe(host.current);
    // Settings flips `data-theme` on <html>; repaint with the new palette.
    const themeObserver = new MutationObserver(() => {
      term.options.theme = readTerminalTheme();
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    term.focus();

    return () => {
      offAdopt();
      offOutput();
      offExit();
      onData.dispose();
      onResize.dispose();
      resizeObserver.disconnect();
      cancelAnimationFrame(fitFrame);
      themeObserver.disconnect();
      term.dispose();
    };
  }, [core, shell]);

  return <div className="terminal-view" ref={host} />;
}
