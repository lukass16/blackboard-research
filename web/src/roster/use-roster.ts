import type { RosterState } from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import type { Core } from "../core";

/** The project's team state, kept live: read once, then replaced by each `roster/changed` push. */
export function useRosterState(core: Core | undefined) {
  const [state, setState] = useState<RosterState>();
  useEffect(() => {
    if (!core) return;
    const off = core.on("roster/changed", setState);
    void core
      .call("roster/state")
      .then(setState)
      .catch(() => {});
    return off;
  }, [core]);
  return [state, setState] as const;
}
