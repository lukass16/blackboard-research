import type { SyncPlacement } from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import type { Core } from "../core";

/** The name to show for a machine id. A machine the account no longer lists is just "another machine". */
const machineName = (placement: SyncPlacement, id: string) =>
  placement.machines.find((machine) => machine.id === id)?.name ?? "another machine";

/** Agents placed on a machine other than home, by name, with that machine's name. Empty when sync is off. */
export function placedOn(placement: SyncPlacement | null): Record<string, string> {
  if (!placement) return {};
  return Object.fromEntries(
    Object.entries(placement.placements).map(([agent, id]) => [agent, machineName(placement, id)]),
  );
}

/** This project's placement, live: read once, then replaced by each push. Null while the chat is not synced. */
export function useSyncPlacement(core?: Core) {
  const [placement, setPlacement] = useState<SyncPlacement | null>(null);
  useEffect(() => {
    const read = () =>
      void core
        ?.call("sync/placement")
        .then(setPlacement)
        .catch(() => setPlacement(null));
    read();
    const offPlaced = core?.on("sync/placed", setPlacement);
    // Turning sync off or on changes whether there is a placement at all.
    const offUpdated = core?.on("sync/updated", read);
    return () => {
      offPlaced?.();
      offUpdated?.();
    };
  }, [core]);
  return [placement, setPlacement] as const;
}

/**
 * Where one agent runs. Home is the default; the other choices are the account's environments. Placement is
 * personal to this project (it lives on the platform, not in git), so a choice applies at once.
 */
export function PlacementField({
  placement,
  agent,
  coordinator,
  busy,
  error,
  onPlace,
}: {
  placement: SyncPlacement;
  agent: string;
  coordinator?: boolean;
  busy?: boolean;
  error?: string;
  onPlace: (machine: string | null) => void;
}) {
  const placed = placement.placements[agent] ?? "";
  const environments = placement.machines.filter((machine) => machine.environment);
  const home = placement.home ? machineName(placement, placement.home) : "this machine";
  return (
    <>
      <label className="settings-field stacked">
        <span>Runs on</span>
        <select
          className="settings-input"
          aria-label="Runs on"
          value={placed}
          // The lead and the tasks live at home, so only the other agents move.
          disabled={busy || coordinator}
          onChange={(event) => onPlace(event.target.value || null)}
        >
          <option value="">Home ({home})</option>
          {placed && !environments.some((machine) => machine.id === placed) ? (
            <option value={placed}>{machineName(placement, placed)}</option>
          ) : null}
          {environments.map((machine) => (
            <option key={machine.id} value={machine.id}>
              {machine.name}
            </option>
          ))}
        </select>
      </label>
      <p className="settings-note">
        {coordinator
          ? "The lead runs at home, with the tasks."
          : "Its turns run on that machine. Code comes back through git. Personal to this project."}
      </p>
      {error ? <p className="settings-hint">{error}</p> : null}
    </>
  );
}

/** The "Runs on" row of Edit agent. Hidden until the chat is synced, since placement needs the platform project. */
export function AgentPlacement({
  core,
  agent,
  coordinator,
}: {
  core: Core;
  agent: string;
  coordinator?: boolean;
}) {
  const [placement, setPlacement] = useSyncPlacement(core);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (!placement) return null;
  return (
    <PlacementField
      placement={placement}
      agent={agent}
      coordinator={coordinator}
      busy={busy}
      error={error}
      onPlace={(machine) => {
        setBusy(true);
        setError(undefined);
        void core
          .call("sync/place", { agent, machine })
          .then(setPlacement)
          .catch((reason: Error) => setError(reason.message))
          .finally(() => setBusy(false));
      }}
    />
  );
}
