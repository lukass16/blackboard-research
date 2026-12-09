import type { GraphFile, GraphPatch, GraphSummary, List } from "@lilac/core/protocol";
import { useCallback, useEffect, useState } from "react";
import type { Core } from "../core";
import { encodeFiles } from "./GraphFiles";

/**
 * The project's graph clones and the one on screen. The clone is a folder of Markdown rows, so it changes
 * under us (a terminal command, an agent, a sync): the core pushes `graphs/changed` and we read it again.
 * An edit asks the core to write the row file and answers with the rebuilt graph.
 */
/** Key and event for "open this graph in the Knowledge window" from outside it. */
export const PICKED_GRAPH = "lilac.graph.picked";
/** Set while the window that is about to mount should open the picked graph, not the gallery. The window clears it. */
export const OPEN_GRAPH = "lilac.graph.open";

/** Rows to point at in the graph about to open (an agent's chat card), as a JSON list. The window clears it. */
export const FOCUS_ROWS = "lilac.graph.focus";

/** The rows a card pointed at, kept for the window to read when it mounts or when a graph is picked. */
export function readFocus(): string[] {
  const kept = sessionStorage.getItem(FOCUS_ROWS);
  return kept ? (JSON.parse(kept) as string[]) : [];
}

/** Show `name` in the Knowledge window, with `rows` pointed at. The window may not be mounted yet, so the choice is also kept for it to read. */
export function showGraph(name: string, rows: string[] = []) {
  localStorage.setItem(PICKED_GRAPH, name);
  sessionStorage.setItem(OPEN_GRAPH, "1");
  if (rows.length) sessionStorage.setItem(FOCUS_ROWS, JSON.stringify(rows));
  else sessionStorage.removeItem(FOCUS_ROWS);
  window.dispatchEvent(new CustomEvent(PICKED_GRAPH, { detail: name }));
}

/** Key and event for "hand this graph to an agent" from outside the Knowledge window (a sidebar row's menu). */
export const GIVE_GRAPH = "lilac.graph.give";

/** Ask the Knowledge window to show the hand-off view for `name`. It may not be mounted yet, so the ask is kept. */
export function giveGraph(name: string) {
  sessionStorage.setItem(GIVE_GRAPH, name);
  window.dispatchEvent(new CustomEvent(GIVE_GRAPH, { detail: name }));
}

export function useGraph(core: Core | undefined) {
  const [graphs, setGraphs] = useState<GraphSummary[]>();
  const [picked, setPicked] = useState<string | undefined>(
    () => globalThis.localStorage?.getItem(PICKED_GRAPH) ?? undefined,
  );
  const [graph, setGraph] = useState<GraphFile>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    const onPick = (event: Event) => setPicked((event as CustomEvent<string>).detail);
    window.addEventListener(PICKED_GRAPH, onPick);
    return () => window.removeEventListener(PICKED_GRAPH, onPick);
  }, []);

  // The shown graph is the one picked, else the first. A removed one falls back the same way.
  const name = graphs?.find((summary) => summary.name === picked)?.name ?? graphs?.[0]?.name;

  useEffect(() => {
    if (!core) return;
    let live = true;
    const list = () =>
      core.call("graphs/list").then(
        (result) => live && setGraphs(result),
        () => live && setGraphs([]),
      );
    void list();
    const off = core.on("graphs/changed", () => void list());
    return () => {
      live = false;
      off();
    };
  }, [core]);

  useEffect(() => {
    if (!core || !name) return setGraph(undefined);
    let live = true;
    const read = () =>
      core.call("graphs/read", { name }).then(
        (result) => {
          if (!live) return;
          setGraph(result);
          setError(undefined);
        },
        (reason: Error) => live && setError(reason.message),
      );
    void read();
    const off = core.on("graphs/changed", (changed) => changed.name === name && void read());
    return () => {
      live = false;
      off();
    };
  }, [core, name]);

  /** Run an edit, and show the graph it answers with. */
  const edit = useCallback(
    (request: Promise<GraphFile> | undefined) =>
      request?.then(
        (result) => {
          setGraph(result);
          setError(undefined);
        },
        (reason: Error) => setError(reason.message),
      ),
    [],
  );

  return {
    graphs,
    name,
    pick: setPicked,
    graph,
    error,
    update: (id: string, patch: GraphPatch) =>
      name ? edit(core?.call("graphs/update", { name, id, patch })) : undefined,
    move: (id: string, to: List) => (name ? edit(core?.call("graphs/move", { name, id, to })) : undefined),
    /** Delete the row's artefact file. The row stays, and a synced clone sends the deletion on its own. */
    detach: (id: string) => (name ? edit(core?.call("graphs/detach", { name, id })) : undefined),
    /** Download the row's PDF if the cache lacks the current copy. Answers with its project path. */
    openPdf: async (id: string) => {
      if (!core || !name) throw new Error("No graph is open.");
      return (await core.call("graphs/pdf", { name, id })).path;
    },
    /** Download the file the row is. Answers with its project path. */
    openOriginal: async (id: string) => {
      if (!core || !name) throw new Error("No graph is open.");
      return (await core.call("graphs/original", { name, id })).path;
    },
    /** Add files dropped on the window. A folder cannot be read, so it counts as failed. */
    addFiles: async (files: File[]) => {
      if (!core || !name) throw new Error("No graph is open.");
      const { encoded, unreadable } = await encodeFiles(files);
      const added = await core.call("graphs/addFiles", { name, files: encoded });
      return {
        ...added,
        failed: [
          ...added.failed,
          ...unreadable.map((file) => ({ name: file, error: "Folders are not supported yet." })),
        ],
      };
    },
    /** Make a token for this graph alone. Answers with the block to paste, holding it. */
    makeToken: async () => {
      if (!core || !name) throw new Error("No graph is open.");
      return (await core.call("graphs/makeToken", { name })).text;
    },
    /** What to paste to an outside agent, with a stand-in for the token, and where to make one. */
    handoff: async () => {
      if (!core || !name) throw new Error("No graph is open.");
      return core.call("graphs/handoff", { name });
    },
  };
}

export type GraphState = ReturnType<typeof useGraph>;
