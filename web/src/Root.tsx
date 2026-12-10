import { useCallback, useEffect, useState } from "react";
import { loadLibs } from "./artefacts/libs";
import type { Bridge, HomeState, Opened } from "./home/bridge";
import { Home } from "./home/Home";
import { addressedProject, pageSiteBridge, pageTitle } from "./site/bridge";
import { showsDemo } from "./site/public-host";
import { SiteHome } from "./site/SiteHome";

// The workspace is the heavy part (editor, dock, terminal). The viewer and the home screen do not need it,
// so a file opened from Finder paints without waiting for it. Chunks are held in state, not `React.lazy`:
// React holds a revealed Suspense fallback for 300 ms, which would delay a file that is ready to show.
const loadApp = () => import("./App");
const loadViewer = () => import("./artefacts/Viewer");
const loadDemo = () => import("./demo/Demo");

/** A code-split module, loaded `delay` ms after `enabled`. `undefined` until it arrives. */
function useChunk<T>(load: () => Promise<T>, enabled: boolean, delay = 0) {
  const [chunk, setChunk] = useState<T>();
  useEffect(() => {
    if (!enabled) return;
    const timer = setTimeout(() => void load().then(setChunk), delay);
    return () => clearTimeout(timer);
  }, [load, enabled, delay]);
  return chunk;
}

/** Inside the desktop app: the home screen until a project is open, then that project's workspace. */
function Desktop({ bridge }: { bridge: Bridge }) {
  const [state, setState] = useState<HomeState>();
  const refresh = useCallback(async () => setState(await bridge.state()), [bridge]);
  useEffect(() => {
    document.documentElement.dataset.platform = bridge.platform;
    void refresh();
  }, [bridge, refresh]);

  // The viewer's chunk and its base stylesheet load at once, so a file opened from Finder paints quickly.
  const viewerChunk = useChunk(loadViewer, true);
  useEffect(() => void loadLibs(["artefact.css"]), []);
  // The workspace loads right away when a project is open, and in the background behind the home screen.
  const appChunk = useChunk(loadApp, state !== undefined, state?.current ? 0 : 300);

  // A file opened from outside. One that belongs to the open project shows in its workspace; any other
  // shows in the viewer, over whatever is there. It does not wait for the project list above.
  const [opened, setOpened] = useState<Opened>();
  useEffect(() => {
    const load = () => void bridge.opened?.().then(setOpened);
    load();
    return bridge.onOpened?.(load);
  }, [bridge]);
  const viewer =
    opened && opened.rel === undefined && viewerChunk ? (
      <viewerChunk.Viewer
        key={opened.seq}
        opened={opened}
        bridge={bridge}
        onOpenedInLilac={refresh}
        onClose={async () => {
          setOpened(undefined);
          await bridge.closeViewer?.();
          await refresh();
        }}
      />
    ) : null;

  // While a project is open, ask the desktop shell whether its core died, and why.
  const [coreError, setCoreError] = useState<string>();
  const openPath = state?.current;
  useEffect(() => {
    setCoreError(undefined);
    if (!openPath) return;
    const timer = setInterval(async () => setCoreError(await bridge.coreError()), 2000);
    return () => clearInterval(timer);
  }, [bridge, openPath]);

  if (!state) return viewer ?? <div className="app" />;
  const project = state.projects.find((item) => item.path === state.current);
  if (!project)
    return (
      <>
        <Home bridge={bridge} state={state} refresh={refresh} />
        {viewer}
      </>
    );
  return (
    <>
      {appChunk ? (
        <appChunk.App
          project={project}
          coreError={coreError}
          opened={opened?.rel === undefined ? undefined : { path: opened.rel, seq: opened.seq }}
          onRestart={async () => {
            const outcome = await bridge.open(project.path);
            setCoreError(outcome.error ?? (await bridge.coreError()));
          }}
          onHome={async () => {
            await bridge.close();
            await refresh();
          }}
        />
      ) : (
        <div className="app" />
      )}
      {viewer}
    </>
  );
}

/**
 * A plain browser has no desktop shell, so it goes straight to the project its core serves. On the hosted
 * site the address picks the project (`?env=&project=`); with none the site home lists the environments
 * and their projects, and the open project's Back button returns there.
 */
function Browser() {
  const demo = showsDemo(window.location);
  const demoChunk = useChunk(loadDemo, demo);
  if (demo) return demoChunk ? <demoChunk.Demo /> : <div className="app" />;
  return <Workspace />;
}

function Workspace() {
  const site = pageSiteBridge();
  const hostedHome = site && !addressedProject(window.location);
  // Tabs of several projects stay tellable apart. Desktop windows and `pnpm dev:web` keep "Blackboard".
  useEffect(() => {
    if (site) document.title = pageTitle(window.location);
  }, [site]);
  const appChunk = useChunk(loadApp, !hostedHome);
  const [coreError, setCoreError] = useState<string>();
  useEffect(() => {
    if (!site || hostedHome) return;
    const timer = setInterval(async () => setCoreError(await site.coreError()), 1000);
    return () => clearInterval(timer);
  }, [site, hostedHome]);
  if (site && hostedHome) return <SiteHome bridge={site} location={window.location} />;
  return appChunk ? <appChunk.App coreError={coreError} onHome={site?.close} /> : <div className="app" />;
}

export function Root() {
  return window.lilac ? <Desktop bridge={window.lilac} /> : <Browser />;
}
