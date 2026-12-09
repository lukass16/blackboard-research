import type { Environment } from "@lilac/core/remote-wire";
import { useCallback, useEffect, useState } from "react";
import { hardwareText } from "../home/Environments";
import { Logo } from "../home/Logo";
import { type PageLocation, projectAddress, type SiteBridge } from "./bridge";
import { isOutdated, kindLabel, lastSeenText, pickEnvironment, START_COMMAND } from "./environment-view";
import { NewProject } from "./NewProject";

/** What the page knows about the account's environments: still asking, failed with no data to show, or a list. */
export type Load =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; environments: Environment[] };

/** The hosted home: asks the site for the account's environments and keeps them fresh while on screen. */
export function SiteHome({
  bridge,
  location,
}: {
  bridge: Pick<SiteBridge, "environments" | "createRemote">;
  location: PageLocation;
}) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [selected, setSelected] = useState(addressedEnvironment(location));

  const reload = useCallback(async () => {
    const result = await bridge.environments();
    // A failed refresh keeps the last good list on screen rather than blanking it.
    setLoad((before) =>
      result.environments
        ? { status: "ready", environments: result.environments }
        : before.status === "ready"
          ? before
          : { status: "error", message: result.error ?? "Could not reach the site." },
    );
  }, [bridge]);

  // Online state changes on its own, so the list refreshes while it is on screen.
  useEffect(() => {
    void reload();
    const timer = setInterval(reload, 10_000);
    return () => clearInterval(timer);
  }, [reload]);

  return (
    <SiteHomeView
      bridge={bridge}
      load={load}
      selected={selected}
      onSelect={setSelected}
      onRetry={() => {
        setLoad({ status: "loading" });
        void reload();
      }}
      location={location}
      now={Date.now()}
    />
  );
}

/** `?env=` on the home page preselects that environment (Back from a project lands here). */
const addressedEnvironment = ({ search }: PageLocation) =>
  new URLSearchParams(search).get("env") ?? undefined;

/** The home's layout for one `Load`: environments on the left, the chosen one's projects on the right. */
export function SiteHomeView({
  bridge,
  load,
  selected,
  onSelect,
  onRetry,
  location,
  now,
}: {
  bridge: Pick<SiteBridge, "createRemote">;
  load: Load;
  selected?: string;
  onSelect: (id: string) => void;
  onRetry: () => void;
  location: PageLocation;
  now: number;
}) {
  const environments = load.status === "ready" ? load.environments : [];
  const environment = pickEnvironment(environments, selected);

  return (
    <div className="site-home">
      <aside className="site-side" aria-label="Environments">
        <div className="site-brand">
          <Logo size={22} accent />
          <span>Lilac</span>
        </div>
        <h2 className="site-heading">Environments</h2>
        {load.status === "loading" ? (
          <div className="site-skeleton" role="status" aria-busy="true" aria-label="Loading environments">
            <i />
            <i />
          </div>
        ) : (
          <ul className="site-envs">
            {environments.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="site-env"
                  aria-current={item.id === environment?.id ? "true" : undefined}
                  onClick={() => onSelect(item.id)}
                >
                  <span
                    className={item.online ? "site-dot online" : "site-dot"}
                    role="img"
                    aria-label={item.online ? "online" : "offline"}
                  />
                  <span className="site-env-text">
                    <span className="site-env-name">{item.name}</span>
                    <span className="site-env-meta">
                      {kindLabel(item)} · {item.online ? "online" : lastSeenText(item, now)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <main className="site-main">
        {load.status === "loading" ? (
          <div className="site-skeleton wide" role="status" aria-busy="true" aria-label="Loading projects">
            <i />
            <i />
            <i />
          </div>
        ) : load.status === "error" ? (
          <section className="site-notice" role="alert">
            <h2>Could not load your environments</h2>
            <p>{load.message}</p>
            <button type="button" onClick={onRetry}>
              Try again
            </button>
          </section>
        ) : environment ? (
          <EnvironmentPane
            key={environment.id}
            bridge={bridge}
            environment={environment}
            location={location}
            now={now}
          />
        ) : (
          <section className="site-notice">
            <h2>No environments yet</h2>
            <p>An environment is a machine that runs your projects and agents. On one, run:</p>
            <Command text="lilac login" />
            <Command text={START_COMMAND} />
            <p className="site-quiet">It appears here as soon as it connects.</p>
          </section>
        )}
      </main>
    </div>
  );
}

/** A shell command to copy, on its own tonal block. */
function Command({ text }: { text: string }) {
  return <code className="site-command">{text}</code>;
}

/** One environment: its name and facts, the New project action, and its projects. */
function EnvironmentPane({
  bridge,
  environment,
  location,
  now,
}: {
  bridge: Pick<SiteBridge, "createRemote">;
  environment: Environment;
  location: PageLocation;
  now: number;
}) {
  const [creating, setCreating] = useState(false);
  const { online, projects } = environment;
  const hardware = hardwareText(environment.facts).split(" · ").filter(Boolean);
  const working = environment.runningAgents;

  return (
    <section className="site-pane" aria-label={environment.name}>
      <header className="site-pane-head">
        <div>
          <h1>{environment.name}</h1>
          <div className="site-chips">
            <span className={online ? "site-chip online" : "site-chip"}>{online ? "Online" : "Offline"}</span>
            <span className="site-chip">{kindLabel(environment)}</span>
            {online
              ? hardware.map((fact) => (
                  <span key={fact} className="site-chip">
                    {fact}
                  </span>
                ))
              : null}
            {working ? <span className="site-chip working">{working} working</span> : null}
            {isOutdated(environment) ? <span className="site-chip warn">needs lilac update</span> : null}
          </div>
        </div>
        <button type="button" className="site-primary" disabled={!online} onClick={() => setCreating(true)}>
          New project
        </button>
      </header>

      {online ? null : (
        <section className="site-notice offline">
          <h2>This environment is offline</h2>
          <p>
            Lilac is not running on it ({lastSeenText(environment, now)}). To start it, run this on that
            machine:
          </p>
          <Command text={START_COMMAND} />
        </section>
      )}

      <h2 className="site-heading">
        Projects <span className="site-count">{projects.length}</span>
      </h2>
      {projects.length === 0 ? (
        <p className="site-empty">
          {online
            ? `No projects on ${environment.name} yet. Create one or clone a repository.`
            : "No projects were reported."}
        </p>
      ) : (
        <ul className="site-projects">
          {projects.map((project) => (
            <li key={project.path}>
              <ProjectCard
                name={project.name}
                path={project.path}
                working={project.runningAgents}
                href={online ? projectAddress(location, environment.id, project.path) : undefined}
              />
            </li>
          ))}
        </ul>
      )}

      {creating ? (
        <NewProject bridge={bridge} environment={environment} onClose={() => setCreating(false)} />
      ) : null}
    </section>
  );
}

/** A project is a link to its address, so it also opens in a new tab. Offline it is a plain, dimmed card. */
function ProjectCard({
  name,
  path,
  working,
  href,
}: {
  name: string;
  path: string;
  working: number;
  href?: string;
}) {
  const body = (
    <>
      <span className="site-project-name">{name}</span>
      <span className="site-project-path" title={path}>
        {path}
      </span>
      <span className="site-project-foot">
        {working ? <span className="site-chip working">{working} working</span> : <span />}
        {href ? <span className="site-open">Open →</span> : null}
      </span>
    </>
  );
  return href ? (
    <a className="site-project" href={href}>
      {body}
    </a>
  ) : (
    <div className="site-project disabled" aria-disabled="true">
      {body}
    </div>
  );
}
