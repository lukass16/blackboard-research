import type { RosterSummary, RosterVersion } from "@lilac/core/remote-wire";
import { useCallback, useEffect, useState } from "react";
import { Dots } from "../roster/Dots";
import { whenLabel } from "../roster/status";
import { BackButton } from "../shell/BackButton";
import type { Bridge } from "./bridge";

const savedAt = (iso: string) => (iso ? whenLabel(Date.parse(iso), Date.now()) : "");
const agentCount = (count: number) => `${count} agent${count === 1 ? "" : "s"}`;

/** One card per roster: name and version, its agents as colors, and when it last changed. */
export function RosterGallery({
  rosters,
  onOpen,
  onDuplicate,
  onDelete,
}: {
  rosters: RosterSummary[];
  onOpen: (name: string) => void;
  onDuplicate: (name: string) => void;
  onDelete: (name: string) => void;
}) {
  if (rosters.length === 0)
    return <p className="home-empty">No saved rosters yet. Save a team from a project's Roster window.</p>;
  return (
    <section className="cards" aria-label="Saved rosters">
      {rosters.map((roster) => (
        <RosterCard
          key={roster.name}
          roster={roster}
          onOpen={() => onOpen(roster.name)}
          onDuplicate={() => onDuplicate(roster.name)}
          onDelete={() => onDelete(roster.name)}
        />
      ))}
    </section>
  );
}

function RosterCard({
  roster,
  onOpen,
  onDuplicate,
  onDelete,
}: {
  roster: RosterSummary;
  onOpen: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  // Delete asks once, in place: the roster and its versions go from the account.
  const [asking, setAsking] = useState(false);
  return (
    <div className="card">
      <button type="button" className="card-open" onClick={onOpen}>
        <span className="card-name">
          {roster.name}
          <span className="card-meta">v{roster.version}</span>
        </span>
        <Dots agents={roster.agents} />
        <span className="card-meta">
          {[agentCount(roster.agents.length), savedAt(roster.updatedAt)].filter(Boolean).join(" · ")}
        </span>
      </button>
      <div className="card-tools">
        {asking ? (
          <span className="env-confirm">
            Delete?
            <button type="button" className="env-link" onClick={onDelete}>
              Yes
            </button>
            <button type="button" className="env-link" onClick={() => setAsking(false)}>
              No
            </button>
          </span>
        ) : (
          <>
            <button type="button" className="env-link" onClick={onDuplicate}>
              Duplicate
            </button>
            <button type="button" className="env-link env-revoke" onClick={() => setAsking(true)}>
              Delete
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** One roster opened: its team, and its versions with Restore. Restoring saves the old one as the newest. */
export function RosterDetail({
  roster,
  versions,
  onRestore,
}: {
  roster: RosterSummary;
  versions: RosterVersion[];
  onRestore: (version: number) => void;
}) {
  return (
    <>
      <div className="roster-detail-head">
        <h2>{roster.name}</h2>
        <span className="card-meta">v{roster.version}</span>
      </div>
      <ul className="roster-team" aria-label="Team">
        {roster.agents.map((agent) => (
          <li key={agent.name}>
            <Dots agents={[agent]} />
            {agent.name}
            {agent.coordinator ? <span className="card-meta">coordinator</span> : null}
          </li>
        ))}
      </ul>
      <h3 className="env-subhead">Versions</h3>
      <ul className="roster-history">
        {versions.map((entry) => (
          <li key={entry.version}>
            <span className="roster-when">v{entry.version}</span>
            <span className="roster-note-text">{entry.note || savedAt(entry.createdAt)}</span>
            <span className="roster-when">{savedAt(entry.createdAt)}</span>
            {entry.version === roster.version ? (
              <span className="roster-current">Current</span>
            ) : (
              <button type="button" onClick={() => onRestore(entry.version)}>
                Restore
              </button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * Rosters: the account's saved teams. A card duplicates or deletes one, and opening it lists its
 * versions with Restore. A roster is edited inside a project (its Roster window), not here. Desktop only.
 */
export function Rosters({
  bridge,
  onBack,
  onSettings,
}: {
  bridge: Bridge;
  onBack: () => void;
  /** Opens Settings on the account, where signing in lives. */
  onSettings: () => void;
}) {
  // `undefined` while loading; `null` when signed out.
  const [rosters, setRosters] = useState<RosterSummary[] | null>();
  const [opened, setOpened] = useState<string>();
  const [versions, setVersions] = useState<RosterVersion[]>([]);
  const [error, setError] = useState<string>();

  const reload = useCallback(async () => {
    if (!(await bridge.account?.())?.signedIn) return setRosters(null);
    const result = await bridge.rosters?.();
    setError(result?.error);
    setRosters(result?.rosters ?? []);
  }, [bridge]);
  useEffect(() => void reload(), [reload]);

  const openRoster = useCallback(
    async (name: string | undefined) => {
      setOpened(name);
      if (!name) return;
      const result = await bridge.rosterVersions?.(name);
      setError(result?.error);
      setVersions(result?.versions ?? []);
    },
    [bridge],
  );

  /** Runs one change, shows its refusal as a line, and reads the list again. */
  async function act(change: () => Promise<{ error?: string } | undefined> | undefined) {
    setError((await change())?.error);
    await reload();
  }

  const roster = rosters?.find((item) => item.name === opened);
  return (
    <section className="roster-gallery" aria-label="Rosters">
      <BackButton onBack={roster ? () => void openRoster(undefined) : onBack} />
      {roster ? (
        <RosterDetail
          roster={roster}
          versions={versions}
          onRestore={(version) =>
            void act(() => bridge.restoreRoster?.(roster.name, version)).then(() => openRoster(roster.name))
          }
        />
      ) : (
        <>
          <h2>Rosters</h2>
          <p className="env-about">
            A roster is a saved team of agents on your account. A new project can start from one, and a
            project saves its team back to one from its Roster window.
          </p>
          {rosters === null ? (
            <div className="env-signin">
              <p className="env-note">Rosters need a Lilac account. Sign in from Settings.</p>
              <button type="button" onClick={onSettings}>
                Open Settings
              </button>
            </div>
          ) : rosters ? (
            <RosterGallery
              rosters={rosters}
              onOpen={(name) => void openRoster(name)}
              onDuplicate={(name) => void act(() => bridge.duplicateRoster?.(name))}
              onDelete={(name) => void act(() => bridge.deleteRoster?.(name))}
            />
          ) : null}
        </>
      )}
      {error ? <p className="home-error">{error}</p> : null}
    </section>
  );
}
