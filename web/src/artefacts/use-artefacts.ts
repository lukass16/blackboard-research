import type { ArtefactEntry } from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import type { Core } from "../core";

/** Every artefact, newest first, re-listed after each write. `undefined` until the first list arrives. */
export function useArtefacts(core: Core | undefined): ArtefactEntry[] | undefined {
  const [entries, setEntries] = useState<ArtefactEntry[]>();
  useEffect(() => {
    if (!core) return;
    let live = true;
    const list = () =>
      core.call("artefacts/list").then(
        (result) => live && setEntries(result),
        () => live && setEntries([]),
      );
    void list();
    const off = core.on("artefacts/changed", () => void list());
    return () => {
      live = false;
      off();
    };
  }, [core]);
  return entries;
}
