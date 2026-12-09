import { useEffect, useRef, useState } from "react";
import { layoutKey, type PersistedLayout, parseLayout, SIDEBAR_WIDTH, WORKSPACE_WIDTH } from "./layout";

// A resize settles (a drag) before it is worth writing.
const SAVE_MS = 300;

type Stored = { sidebar: number; sidebarOpen: boolean; workspace: number; workspaceOpen: boolean };

const DEFAULTS: Stored = {
  sidebar: SIDEBAR_WIDTH.initial,
  sidebarOpen: false,
  workspace: WORKSPACE_WIDTH.initial,
  workspaceOpen: false,
};

function readStored(projectId: string | undefined): Stored {
  const layout = projectId && parseLayout(localStorage.getItem(layoutKey(projectId)), projectId);
  if (!layout) return DEFAULTS;
  return {
    sidebar: layout.sidebar.width,
    sidebarOpen: layout.sidebar.open,
    workspace: layout.workspaceWidth,
    workspaceOpen: layout.workspaceOpen !== false,
  };
}

/**
 * Saves and restores one project's side columns: width and whether each is open. The wishes are what was
 * saved; the shell decides whether a wish is inline or an overlay. Which panes sit where is in panes.ts.
 */
export function useLayout(projectId: string | undefined) {
  const [stored, setStored] = useState(() => readStored(projectId));
  // Session only: an auto-collapsed column shown again as an overlay.
  const [sidebarReveal, setSidebarReveal] = useState(false);
  const [workspaceReveal, setWorkspaceReveal] = useState(false);
  // The window is the right width until the shell is measured, so the first paint does not overflow.
  const [shellWidth, setShellWidth] = useState(() => window.innerWidth);
  const shellRef = useRef<HTMLDivElement>(null);
  // A project id that arrives after the first render (a plain browser) loads its widths then.
  const loadedFor = useRef(projectId);
  const saved = useRef(false);

  useEffect(() => {
    if (!projectId || loadedFor.current === projectId) return;
    loadedFor.current = projectId;
    saved.current = false;
    setStored(readStored(projectId));
    setSidebarReveal(false);
    setWorkspaceReveal(false);
  }, [projectId]);

  // Not before the first change, so a fresh mount cannot overwrite what is saved.
  useEffect(() => {
    if (!projectId || !saved.current) {
      saved.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      const layout: PersistedLayout = {
        version: 1,
        projectId,
        sidebar: { width: stored.sidebar, open: stored.sidebarOpen },
        workspaceWidth: stored.workspace,
        workspaceOpen: stored.workspaceOpen,
      };
      localStorage.setItem(layoutKey(projectId), JSON.stringify(layout));
    }, SAVE_MS);
    return () => clearTimeout(timer);
  }, [projectId, stored]);

  // One measurement for every breakpoint. The shell element is the box the panes share.
  useEffect(() => {
    const el = shellRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const next = Math.round(entries[0]?.contentRect.width ?? 0);
      setShellWidth((prev) => (prev === next ? prev : next));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const clamp = (width: number, bounds: { min: number; max: number }) =>
    Math.min(bounds.max, Math.max(bounds.min, width));

  return {
    shellRef,
    shellWidth,
    sidebarWidth: stored.sidebar,
    sidebarOpen: stored.sidebarOpen,
    workspaceWidth: stored.workspace,
    workspaceOpen: stored.workspaceOpen,
    sidebarReveal,
    workspaceReveal,
    setSidebarReveal,
    setWorkspaceReveal,
    resizeSidebar: (width: number) => setStored((s) => ({ ...s, sidebar: clamp(width, SIDEBAR_WIDTH) })),
    resizeWorkspace: (width: number) =>
      setStored((s) => ({ ...s, workspace: clamp(width, WORKSPACE_WIDTH) })),
    setSidebarOpen: (open: boolean) => setStored((s) => ({ ...s, sidebarOpen: open })),
    setWorkspaceOpen: (open: boolean) => setStored((s) => ({ ...s, workspaceOpen: open })),
    resetLayout: () => {
      setStored(DEFAULTS);
      setSidebarReveal(false);
      setWorkspaceReveal(false);
    },
  };
}
