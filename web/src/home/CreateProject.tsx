import type { RosterSummary } from "@lilac/core/remote-wire";
import { type FormEvent, useEffect, useState } from "react";
import { Dots } from "../roster/Dots";
import type { Bridge } from "./bridge";
import { Dialog } from "./Dialog";

/** The Roster row: which saved team the project starts with, shown with its agents' colors. Hidden with none. */
export function RosterChoice({
  rosters,
  value,
  onChange,
}: {
  rosters: RosterSummary[];
  value: string;
  onChange: (name: string) => void;
}) {
  if (rosters.length === 0) return null;
  const picked = rosters.find((item) => item.name === value);
  return (
    <div className="dialog-field">
      <span>Roster</span>
      <div className="roster-choice">
        <select aria-label="Roster" value={value} onChange={(event) => onChange(event.target.value)}>
          <option value="">Default team</option>
          {rosters.map((item) => (
            <option key={item.name} value={item.name}>
              {item.name} v{item.version}
            </option>
          ))}
        </select>
        {picked ? <Dots agents={picked.agents} /> : null}
      </div>
    </div>
  );
}

/**
 * Create project, like GitHub's new-repo page: a name, a location from the native folder picker (the
 * default parent to start), the resulting path, and Create. A signed-in account with saved rosters also
 * gets a Roster row: the project starts with that team instead of the default one.
 */
export function CreateProject({
  bridge,
  busy,
  onCreate,
  onClose,
}: {
  bridge: Bridge;
  busy: boolean;
  onCreate: (name: string, parent: string | undefined, roster: string | undefined) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [parent, setParent] = useState<string>();
  const [resulting, setResulting] = useState<string>();
  // The account's rosters. Signed out, offline, or none saved leaves the list empty and hides the row.
  const [rosters, setRosters] = useState<RosterSummary[]>([]);
  const [roster, setRoster] = useState("");
  const picked = rosters.find((item) => item.name === roster);

  useEffect(() => {
    void bridge.rosters?.().then((found) => setRosters(found.rosters ?? []));
  }, [bridge]);

  useEffect(() => {
    void bridge.projectsParent?.().then(setParent);
  }, [bridge]);

  // The folder the project would get (the name becomes a folder slug), shown before anything is made.
  useEffect(() => {
    if (!parent || !name.trim()) return setResulting(undefined);
    void bridge.projectPath?.(parent, name).then(setResulting);
  }, [bridge, parent, name]);

  const choose = async () => {
    const picked = await bridge.pickParent?.();
    if (picked) setParent(picked);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (resulting) onCreate(name.trim(), parent, picked?.name);
  };

  return (
    <Dialog title="Create project" onClose={onClose}>
      <form className="dialog-form" onSubmit={submit}>
        <label>
          <span>Project name</span>
          <input
            ref={(input) => input?.focus()}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="fiber-traps"
          />
        </label>
        <div className="dialog-field">
          <span>Location</span>
          <div className="dialog-location">
            <span className="dialog-path" title={parent}>
              {parent ?? "…"}
            </span>
            <button type="button" onClick={choose}>
              Choose…
            </button>
          </div>
        </div>
        <RosterChoice rosters={rosters} value={roster} onChange={setRoster} />
        <p className="dialog-meta" aria-live="polite">
          {resulting ? `Creates ${resulting}` : "Name the project to see where it will be created."}
        </p>
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={busy || !resulting}>
            Create
          </button>
        </div>
      </form>
    </Dialog>
  );
}
