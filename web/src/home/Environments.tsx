import { PROTOCOL_VERSION } from "@lilac/core/protocol";
import type { Environment, Machine } from "@lilac/core/remote-wire";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { BackButton } from "../shell/BackButton";
import type { Bridge, Outcome } from "./bridge";

type Lists = { environments: Environment[]; machines: Machine[] };

/** "8 CPUs · 64 GB · 2 GPUs", from what the worker reported. */
export function hardwareText(facts: Environment["facts"]) {
  if (!facts) return "";
  const parts = [`${facts.cpus} CPUs`, `${Math.round(facts.memoryBytes / 2 ** 30)} GB`];
  if (facts.gpus.length) parts.push(`${facts.gpus.length} GPU${facts.gpus.length > 1 ? "s" : ""}`);
  return parts.join(" · ");
}

/**
 * Environments: the machines this account can run projects on. Each shows whether it is online, its
 * hardware and projects, and can be revoked. Signing in lives in Settings. Desktop only.
 */
export function Environments({
  bridge,
  onBack,
  onSettings,
  run,
}: {
  bridge: Bridge;
  onBack: () => void;
  /** Opens Settings on the account, where signing in lives. */
  onSettings: () => void;
  /** Open-like calls go through the home screen, which shows progress and errors and refreshes. */
  run: (what: string, action: () => Promise<Outcome>) => Promise<void>;
}) {
  const [signedIn, setSignedIn] = useState<boolean>();
  const [lists, setLists] = useState<Lists>({ environments: [], machines: [] });
  const [error, setError] = useState<string>();

  const reload = useCallback(async () => {
    const next = await bridge.account?.();
    setSignedIn(next?.signedIn);
    if (!next?.signedIn) return setLists({ environments: [], machines: [] });
    const result = await bridge.environments?.();
    setError(result?.error);
    setLists({ environments: result?.environments ?? [], machines: result?.machines ?? [] });
  }, [bridge]);

  // Online state changes on its own, so the list refreshes while it is on screen.
  useEffect(() => {
    void reload();
    const timer = setInterval(reload, 10_000);
    return () => clearInterval(timer);
  }, [reload]);

  async function act(action: () => Promise<{ error?: string } | undefined> | undefined) {
    setError((await action())?.error);
    await reload();
  }

  const others = lists.machines.filter((machine) => !machine.isEnvironment);

  return (
    <section className="environments" aria-label="Environments">
      <BackButton onBack={onBack} />
      <h2>Environments</h2>
      <p className="env-about">
        An environment is another machine, such as a lab server or a cloud box, that runs{" "}
        <code>lilac worker</code> and is signed in to your account. Its projects and agents run there, on its
        CPUs and GPUs, and open in this app like local ones. Nothing to expose: the connection goes through
        Lilac's relay.
      </p>

      {signedIn === false ? (
        <div className="env-signin">
          <p className="env-note">Environments need a Lilac account. Sign in from Settings.</p>
          <button type="button" onClick={onSettings}>
            Open Settings
          </button>
        </div>
      ) : signedIn ? (
        <>
          <ul className="env-list">
            <li className="env-row">
              <div className="env-line">
                <span className="env-status online" />
                <span className="env-name">This computer</span>
                <span className="env-meta">local</span>
              </div>
            </li>
            {lists.environments.map((environment) => (
              <EnvironmentRow
                key={environment.id}
                bridge={bridge}
                environment={environment}
                run={run}
                onRevoke={() => act(() => bridge.revoke?.(environment.id))}
              />
            ))}
          </ul>
          {lists.environments.length === 0 ? (
            <p className="env-note">
              Run <code>lilac login</code> and <code>lilac worker</code> on a machine to add it here.
            </p>
          ) : null}
          {others.length ? (
            <>
              <h3 className="env-subhead">Other sign-ins</h3>
              <ul className="env-list">
                {others.map((machine) => (
                  <li key={machine.id} className="env-row">
                    <div className="env-line">
                      <span className="env-name">{machine.name}</span>
                      <span className="env-meta">{machine.current ? "this app" : machine.client}</span>
                      <RevokeButton onRevoke={() => act(() => bridge.revoke?.(machine.id))} />
                    </div>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </>
      ) : null}

      {error ? <p className="home-error">{error}</p> : null}
    </section>
  );
}

/** Revoke asks once, in place: the machine loses its access at once and must sign in again. */
function RevokeButton({ onRevoke }: { onRevoke: () => void }) {
  const [asking, setAsking] = useState(false);
  return asking ? (
    <span className="env-confirm">
      Revoke?
      <button type="button" className="env-link" onClick={onRevoke}>
        Yes
      </button>
      <button type="button" className="env-link" onClick={() => setAsking(false)}>
        No
      </button>
    </span>
  ) : (
    <button type="button" className="env-link env-revoke" onClick={() => setAsking(true)}>
      Revoke
    </button>
  );
}

function EnvironmentRow({
  bridge,
  environment,
  run,
  onRevoke,
}: {
  bridge: Bridge;
  environment: Environment;
  run: (what: string, action: () => Promise<Outcome>) => Promise<void>;
  onRevoke: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const { facts, online } = environment;
  const outdated = environment.protocolVersion !== null && environment.protocolVersion !== PROTOCOL_VERSION;
  const working = environment.runningAgents;
  const meta = [
    environment.kind === "machine" ? "" : environment.kind,
    online ? hardwareText(facts) : "offline",
    working ? `${working} working` : "",
  ].filter(Boolean);

  const create = (event: FormEvent) => {
    event.preventDefault();
    if (!draft.trim()) return;
    void run(
      `new:${environment.id}`,
      () => bridge.createRemote?.(environment.id, draft) ?? Promise.resolve({}),
    );
  };

  return (
    <li className="env-row">
      <div className="env-line">
        <span className={online ? "env-status online" : "env-status"} />
        <button type="button" className="env-name" aria-expanded={open} onClick={() => setOpen(!open)}>
          {environment.name}
        </button>
        <span className="env-meta">{meta.join(" · ")}</span>
        {outdated ? <span className="env-flag">needs lilac update</span> : null}
        {facts?.sandbox === "unavailable" ? <span className="env-flag">not sandboxed</span> : null}
        <RevokeButton onRevoke={onRevoke} />
      </div>
      {open ? (
        <div className="env-projects">
          {environment.projects.map((project) => (
            <div key={project.path} className="env-project">
              <span title={project.path}>{project.name}</span>
              <span className="env-meta">
                {project.runningAgents ? `${project.runningAgents} working` : ""}
              </span>
              <button
                type="button"
                className="env-link"
                disabled={!online}
                onClick={() =>
                  run(
                    project.path,
                    () =>
                      bridge.openRemote?.({
                        environment: environment.id,
                        name: environment.name,
                        online,
                        path: project.path,
                      }) ?? Promise.resolve({}),
                  )
                }
              >
                Open
              </button>
            </div>
          ))}
          {online ? (
            <form onSubmit={create}>
              <input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="New project name, or a git URL to clone"
                aria-label={`New project on ${environment.name}`}
              />
            </form>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
