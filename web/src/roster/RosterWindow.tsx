import type { RosterMember, RosterState } from "@lilac/core/protocol";
import type { RosterSummary } from "@lilac/core/remote-wire";
import { type CSSProperties, type FormEvent, useCallback, useEffect, useState } from "react";
import { Empty } from "../shell/Empty";
import { themeColor } from "../theme-color";
import { useApp } from "../workspace/app-context";
import { Dots } from "./Dots";
import { rosterFlags, rosterStatus, whenLabel } from "./status";
import { useRosterState } from "./use-roster";

type Panel = "new" | "change" | undefined;

/**
 * The project's team: which saved roster it came from and whether it was edited since, the buttons that
 * save it to your account or replace it, and the last 10 teams with Restore. Saving and changing need a
 * signed-in account; the history works without one.
 */
export function RosterWindow() {
  const { core, roster: members } = useApp();
  const [state, setState] = useRosterState(core);
  // `null` once the account says nobody is signed in.
  const [rosters, setRosters] = useState<RosterSummary[] | null>();
  const [panel, setPanel] = useState<Panel>();
  const [stale, setStale] = useState<number>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const loadRosters = useCallback(
    () =>
      core
        ?.call("roster/list")
        .then(setRosters)
        .catch(() => setRosters(null)),
    [core],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: a save changes the account's list
  useEffect(() => void loadRosters(), [loadRosters, state?.from?.version]);

  if (!state) return <Empty icon="agents" title="Roster" hint="The team loads when the core is connected." />;

  /** Runs one core call, shows its refusal as a line, and keeps the buttons off while it runs. */
  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  const save = (name: string, baseVersion: number) =>
    act(async () => {
      const saved = await core?.call("roster/save", { name, baseVersion });
      if (!saved) return;
      setState(saved.state);
      setStale(saved.stale);
      if (saved.stale === undefined) setPanel(undefined);
    });

  const pull = (name: string, version?: number) =>
    act(async () => {
      const next = await core?.call("roster/pull", { name, version });
      if (next) setState(next);
      setPanel(undefined);
      setStale(undefined);
    });

  const restore = (at: number) =>
    act(async () => {
      const next = await core?.call("roster/restore", { at });
      if (next) setState(next);
    });

  return (
    <RosterView
      state={state}
      members={members}
      rosters={rosters}
      panel={panel}
      stale={stale}
      error={error}
      busy={busy}
      onPanel={setPanel}
      onSave={(name, baseVersion) => void save(name, baseVersion)}
      onPull={(name, version) => void pull(name, version)}
      onRestore={(at) => void restore(at)}
    />
  );
}

type ViewProps = {
  state: RosterState;
  members: RosterMember[];
  /** `null` once the account says nobody is signed in; `undefined` while loading. */
  rosters: RosterSummary[] | null | undefined;
  panel: Panel;
  stale?: number;
  error?: string;
  busy: boolean;
  onPanel: (panel: Panel) => void;
  onSave: (name: string, baseVersion: number) => void;
  onPull: (name: string, version?: number) => void;
  onRestore: (at: number) => void;
};

/** The window's picture, with no state of its own, so each state of the team can be rendered and tested. */
export function RosterView(props: ViewProps) {
  const { state, members, rosters, panel, stale, error, busy, onPanel, onSave, onPull, onRestore } = props;
  const status = rosterStatus(state);
  const from = state.from;
  const signedOut = rosters === null;
  const saveAsNew = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
    if (name) onSave(name, 0);
  };

  const history = [...state.history].reverse();
  const flags = rosterFlags(status);

  return (
    <div className="roster-window">
      <header className="roster-head">
        <h2 className="roster-title">
          {status.title}
          {flags.map((flag) => (
            <span key={flag} className={flag === "Edited" ? "roster-chip edited" : "roster-chip update"}>
              {flag}
            </span>
          ))}
        </h2>
        <div className="roster-actions">
          {from ? (
            <button
              type="button"
              disabled={busy || signedOut}
              onClick={() => onSave(from.name, from.version)}
            >
              Save as v{from.version + 1}
            </button>
          ) : null}
          <button
            type="button"
            disabled={busy || signedOut}
            aria-pressed={panel === "new"}
            onClick={() => onPanel(panel === "new" ? undefined : "new")}
          >
            Save as new…
          </button>
          <button
            type="button"
            disabled={busy || signedOut}
            aria-pressed={panel === "change"}
            onClick={() => onPanel(panel === "change" ? undefined : "change")}
          >
            Change…
          </button>
          {from && status.update ? (
            <button type="button" disabled={busy} onClick={() => onPull(from.name)}>
              Pull v{status.update}
            </button>
          ) : null}
          {from && state.edited ? (
            <button type="button" disabled={busy} onClick={() => onPull(from.name, from.version)}>
              Reset
            </button>
          ) : null}
        </div>
      </header>

      {signedOut ? (
        <p className="roster-note">Sign in to save rosters or change this team. Run `lilac login`.</p>
      ) : null}
      {stale !== undefined && from ? (
        <p className="roster-note" role="status">
          {from.name} is at v{stale} on your account. Save on top of it, or keep this team as a new roster.
          <button type="button" disabled={busy} onClick={() => onSave(from.name, stale)}>
            Save as v{stale + 1}
          </button>
        </p>
      ) : null}
      {error ? (
        <p className="roster-note error" role="alert">
          {error}
        </p>
      ) : null}

      {panel === "new" ? (
        <form className="roster-panel" onSubmit={saveAsNew}>
          <input
            name="name"
            aria-label="Roster name"
            placeholder="theory-team"
            // biome-ignore lint/a11y/noAutofocus: the field is the whole panel
            autoFocus
            spellCheck={false}
          />
          <button type="submit" disabled={busy}>
            Save
          </button>
        </form>
      ) : null}
      {panel === "change" ? (
        <div className="roster-panel list">
          {rosters?.length ? (
            rosters.map((roster) => (
              <button
                type="button"
                key={roster.name}
                className="roster-pick"
                disabled={busy}
                onClick={() => onPull(roster.name)}
              >
                <Dots agents={roster.agents} />
                <span className="roster-pick-name">{roster.name}</span>
                <span className="roster-version">v{roster.version}</span>
              </button>
            ))
          ) : (
            <p className="roster-empty">No saved rosters yet. Save this team to start one.</p>
          )}
          <p className="roster-hint">The current team stays in History.</p>
        </div>
      ) : null}

      <ul className="roster-team" aria-label="Team">
        {members.map((member) => (
          <li key={member.name} style={{ "--agent-color": themeColor(member.color) } as CSSProperties}>
            <Dots agents={[member]} />
            {member.name}
          </li>
        ))}
      </ul>

      <h3 className="roster-section">History</h3>
      <ul className="roster-history">
        {history.map((entry, index) => (
          <li key={entry.at}>
            <span className="roster-when">{whenLabel(entry.at)}</span>
            <span className="roster-note-text">{entry.note}</span>
            <Dots agents={entry.agents} />
            {index === 0 ? (
              <span className="roster-current">Current</span>
            ) : (
              <button type="button" disabled={busy} onClick={() => onRestore(entry.at)}>
                Restore
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
