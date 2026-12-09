import type { SyncStatus } from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import type { Core } from "../core";
import { useSyncPlacement } from "./AgentPlacement";

/** What the status chip says, and the color that carries its meaning. */
const STATES: Record<
  Exclude<SyncStatus["state"], "off">,
  { label: (unsent: number) => string; tone: string }
> = {
  synced: { label: () => "Synced", tone: "ok" },
  waiting: { label: (unsent) => `${unsent} waiting`, tone: "warn" },
  offline: { label: () => "Offline", tone: "bad" },
};

/**
 * Share this project's chat with its other machines. Off by default. Turning it on needs a signed-in account.
 * The platform keeps a copy of the lines for as long as you let it; "Delete synced copy" removes it.
 */
export function SyncControl({
  status,
  signedIn,
  busy,
  error,
  environments = [],
  notice,
  onToggle,
  onDelete,
  onJoin,
}: {
  status: SyncStatus;
  signedIn: boolean;
  busy?: boolean;
  error?: string;
  /** Online environments that can join this project. */
  environments?: Array<{ id: string; name: string }>;
  /** What the last join did, in words. */
  notice?: string;
  onToggle: (on: boolean) => void;
  onDelete: () => void;
  onJoin?: (environment: string) => void;
}) {
  const on = status.state !== "off";
  const chip = on ? STATES[status.state as keyof typeof STATES] : undefined;
  return (
    <>
      <div className="settings-field" id="sync">
        <span>Sync chat</span>
        <div className="sync-controls">
          {chip ? (
            <span className={`sync-status ${chip.tone}`}>
              <span className="sync-dot" />
              {chip.label(status.unsent)}
            </span>
          ) : null}
          <div className="segmented">
            {([false, true] as const).map((value) => (
              <button
                key={String(value)}
                type="button"
                className={on === value ? "active" : ""}
                disabled={busy || (value && !signedIn)}
                onClick={() => on !== value && onToggle(value)}
              >
                {value ? "On" : "Off"}
              </button>
            ))}
          </div>
        </div>
      </div>
      <p className="settings-note">
        {signedIn
          ? "Keeps this chat on your other machines, and in your account. Off by default."
          : "Sign in under Accounts to sync this chat."}
      </p>
      {on ? (
        <div className="settings-field">
          <span>Synced copy</span>
          <div className="segmented">
            <button type="button" disabled={busy} onClick={onDelete}>
              Delete synced copy
            </button>
          </div>
        </div>
      ) : null}
      {on && environments.length > 0 ? (
        <>
          <EnvironmentPicker environments={environments} busy={!!busy} onJoin={(id) => onJoin?.(id)} />
          <p className="settings-note">
            It clones this project from git, joins the chat, and keeps running with the app closed. Then you
            can place agents on it.
          </p>
        </>
      ) : null}
      {notice ? <p className="settings-note">{notice}</p> : null}
      {error ? <p className="settings-hint">{error}</p> : null}
    </>
  );
}

/** The project's chat sync, live: read once, then replaced by each `sync/updated` push. */
export function SyncSection({ core }: { core?: Core }) {
  const [status, setStatus] = useState<SyncStatus>({ state: "off", unsent: 0 });
  const [signedIn, setSignedIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [placement] = useSyncPlacement(core);

  useEffect(() => {
    void core?.call("sync/status").then(({ signedIn: yes, ...rest }) => {
      setSignedIn(yes);
      setStatus(rest);
    });
    return core?.on("sync/updated", setStatus);
  }, [core]);

  const run = (method: "sync/on" | "sync/off" | "sync/delete") => {
    setBusy(true);
    setError(undefined);
    void core
      ?.call(method)
      .then(setStatus)
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setBusy(false));
  };

  const join = (environment: string) => {
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    void core
      ?.call("sync/join", { environment })
      .then(({ name }) => setNotice(`Asked ${name} to join. Its core starts there in a moment.`))
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setBusy(false));
  };

  return (
    <SyncControl
      status={status}
      environments={placement?.machines.filter((machine) => machine.environment && machine.online)}
      notice={notice}
      onJoin={join}
      signedIn={signedIn}
      busy={busy}
      error={error}
      onToggle={(on) => run(on ? "sync/on" : "sync/off")}
      onDelete={() => run("sync/delete")}
    />
  );
}

/** Choose an online environment to add; the choice is local until Add is pressed. */
function EnvironmentPicker({
  environments,
  busy,
  onJoin,
}: {
  environments: Array<{ id: string; name: string }>;
  busy: boolean;
  onJoin: (environment: string) => void;
}) {
  const [pick, setPick] = useState("");
  return (
    <div className="settings-field">
      <span>Add environment</span>
      <div className="sync-controls">
        <select
          className="settings-input"
          aria-label="Environment"
          value={pick}
          onChange={(event) => setPick(event.target.value)}
        >
          <option value="">Choose one</option>
          {environments.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <div className="segmented">
          <button type="button" disabled={busy || !pick} onClick={() => onJoin(pick)}>
            Add
          </button>
        </div>
      </div>
    </div>
  );
}
