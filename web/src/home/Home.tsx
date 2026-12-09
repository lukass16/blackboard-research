import { useState } from "react";
import { useCore } from "../core";
import { Guide } from "../Guide";
import { loadPrefs, type Prefs, savePrefs } from "../settings/prefs";
import { SettingsWindow } from "../settings/SettingsWindow";
import { BackButton } from "../shell/BackButton";
import { TitleBar } from "../TitleBar";
import { themeColor } from "../theme-color";
import type { Bridge, HomeState, Outcome, Project } from "./bridge";
import { CreateProject } from "./CreateProject";
import { Dialog } from "./Dialog";
import { EditProject } from "./EditProject";
import { Environments } from "./Environments";
import { lastOpenedText, progressText } from "./format";
import { Logo } from "./Logo";
import { Rosters } from "./Rosters";
import { AgentsFooter } from "./Setup";

/** Shown when no project is open: pick a saved project, open one, or create one. */
export function Home({
  bridge,
  state,
  refresh,
}: {
  bridge: Bridge;
  state: HomeState;
  refresh: () => Promise<void>;
}) {
  // What is being opened right now (a project path, or a dialog), and why the last attempt failed.
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  // A picked folder that is not a lilac project yet, waiting for the user to say whether to set it up.
  const [plainFolder, setPlainFolder] = useState<string>();
  // The project list is the main view; Archived and Environments replace it, each with a Back button.
  const [view, setView] = useState<"projects" | "archived" | "environments" | "rosters">("projects");
  // At most one dialog is open: Create project, a card's editor, or the Remove confirmation.
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Project>();
  const [removing, setRemoving] = useState<Project>();
  // First launch shows the welcome guide over the project picker. Dismissing it is permanent.
  const [prefs, setPrefs] = useState<Prefs>(() => loadPrefs());
  const [guideOpen, setGuideOpen] = useState(() => !prefs.guideSeen);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The desktop shell runs a small core on the home screen, only for the Install and Log in terminal.
  const core = useCore();

  // Run an open-like call; on success the state refresh moves the window into the project.
  async function run(what: string, action: () => Promise<Outcome>) {
    setBusy(what);
    setError(undefined);
    setPlainFolder(undefined);
    const outcome = await action();
    setError(outcome.error);
    setPlainFolder(outcome.notProject);
    setBusy(undefined);
    await refresh();
  }

  // Question counts describe the research tree, which is hidden until Experimental is on.
  const showResearch = loadPrefs().experimental;
  const active = state.projects.filter((project) => !project.archived);
  const archived = state.projects.filter((project) => project.archived);

  const dismissGuide = () => {
    setGuideOpen(false);
    const prefs = loadPrefs();
    if (!prefs.guideSeen) savePrefs({ ...prefs, guideSeen: true });
  };

  const cardFor = (project: Project) => (
    <ProjectCard
      key={project.path}
      bridge={bridge}
      project={project}
      showResearch={showResearch}
      opening={busy === project.path}
      disabled={!!busy}
      onOpen={() =>
        run(project.path, () => {
          const remote = project.remote;
          return remote && bridge.openRemote ? bridge.openRemote(remote) : bridge.open(project.path);
        })
      }
      onEdit={() => setEditing(project)}
      onArchive={() => bridge.archive(project.path, !project.archived).then(refresh)}
      onRemove={() => setRemoving(project)}
    />
  );

  return (
    <div className="app home">
      <TitleBar />
      <main className="home-body">
        <Logo size={72} wordmark />
        {view === "rosters" ? (
          <Rosters
            bridge={bridge}
            onBack={() => setView("projects")}
            onSettings={() => setSettingsOpen(true)}
          />
        ) : view === "environments" ? (
          <Environments
            bridge={bridge}
            run={run}
            onBack={() => setView("projects")}
            onSettings={() => setSettingsOpen(true)}
          />
        ) : view === "archived" ? (
          <section className="archived" aria-label="Archived projects">
            <BackButton onBack={() => setView("projects")} />
            <h2>Archived</h2>
            {archived.length > 0 ? (
              <div className="cards">{archived.map(cardFor)}</div>
            ) : (
              <p className="home-empty">Nothing archived.</p>
            )}
          </section>
        ) : (
          <>
            <div className="home-actions">
              <button type="button" disabled={!!busy} onClick={() => run("folder", bridge.openFolder)}>
                Open project
              </button>
              <button type="button" disabled={!!busy} onClick={() => setCreating(true)}>
                New project
              </button>
            </div>
            {error ? <p className="home-error">{error}</p> : null}
            {plainFolder ? (
              <section className="home-dialog" role="alertdialog" aria-labelledby="plain-folder-title">
                <h2 id="plain-folder-title">This folder isn't a Blackboard project</h2>
                <p title={plainFolder}>
                  {plainFolder} has no project file yet. Set up Blackboard here to add one and start a project
                  in it.
                </p>
                <div className="home-dialog-actions">
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => run("setup", () => bridge.setup(plainFolder))}
                  >
                    Set up Blackboard here
                  </button>
                  <button type="button" disabled={!!busy} onClick={() => setPlainFolder(undefined)}>
                    Cancel
                  </button>
                </div>
              </section>
            ) : null}
            {active.length > 0 ? (
              <section className="cards" aria-label="Saved projects">
                {active.map(cardFor)}
              </section>
            ) : (
              <p className="home-empty">No saved projects yet.</p>
            )}
            {archived.length > 0 ? (
              <button type="button" className="home-link" onClick={() => setView("archived")}>
                Archived ({archived.length})
              </button>
            ) : null}
          </>
        )}
        {busy ? <p className="home-busy">Opening…</p> : null}
        <AgentsFooter
          core={core}
          onSettings={() => setSettingsOpen(true)}
          onEnvironments={bridge.account ? () => setView("environments") : undefined}
          onRosters={bridge.rosters ? () => setView("rosters") : undefined}
        />
      </main>
      {creating ? (
        <CreateProject
          bridge={bridge}
          busy={!!busy}
          onClose={() => setCreating(false)}
          onCreate={(name, parent, roster) => {
            setCreating(false);
            void run("new", () => bridge.create(name, parent, roster));
          }}
        />
      ) : null}
      {editing ? (
        <EditProject
          project={editing}
          palette={state.palette}
          onClose={() => setEditing(undefined)}
          onSave={(look) => {
            setEditing(undefined);
            void bridge.editProject(editing.path, look).then(refresh);
          }}
        />
      ) : null}
      {removing ? (
        <Dialog title="Remove project?" onClose={() => setRemoving(undefined)}>
          <p className="dialog-text">
            This deletes the <code>.lilac</code> folder in {removing.name}: its notes, history and settings
            for Blackboard. Your other files stay. To keep the data, archive it instead.
          </p>
          <div className="dialog-actions">
            <button type="button" onClick={() => setRemoving(undefined)}>
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                setRemoving(undefined);
                void bridge.remove(removing.path).then(refresh);
              }}
            >
              Remove
            </button>
          </div>
        </Dialog>
      ) : null}
      {settingsOpen ? (
        <SettingsWindow
          prefs={prefs}
          section={view === "environments" || view === "rosters" ? "accounts" : undefined}
          onPrefs={(patch) => {
            const next = { ...prefs, ...patch };
            setPrefs(next);
            savePrefs(next);
          }}
          onShowGuide={() => {
            setSettingsOpen(false);
            setGuideOpen(true);
          }}
          onClose={() => setSettingsOpen(false)}
        />
      ) : null}
      {guideOpen ? <Guide onDismiss={dismissGuide} core={core} /> : null}
    </div>
  );
}

function ProjectCard({
  bridge,
  project,
  showResearch,
  opening,
  disabled,
  onOpen,
  onEdit,
  onArchive,
  onRemove,
}: {
  bridge: Bridge;
  project: Project;
  showResearch: boolean;
  opening: boolean;
  disabled: boolean;
  onOpen: () => void;
  onEdit: () => void;
  onArchive: () => void;
  onRemove: () => void;
}) {
  const remote = project.remote;
  return (
    <article className={opening ? "card opening" : "card"}>
      <button
        type="button"
        className="card-open"
        disabled={disabled || project.missing || remote?.online === false}
        onClick={onOpen}
      >
        <span className="card-name">
          <span className="dot" style={{ background: themeColor(project.color) }} />
          {project.name}
        </span>
        <span className="card-path" title={remote?.path ?? project.path}>
          {remote?.path ?? project.path}
        </span>
        <span className="card-meta">
          {remote
            ? `${remote.name}${remote.online ? "" : " · offline"}`
            : project.missing
              ? "Folder not found"
              : lastOpenedText(project.lastOpened, Date.now())}
        </span>
        {project.missing || remote || !showResearch ? null : (
          <span className="card-meta">{progressText(project.progress)}</span>
        )}
      </button>
      {/* Edit, Archive, Reveal and Remove belong to this computer's list; a remote project is listed by its environment. */}
      {remote ? null : (
        <div className="card-tools">
          <button type="button" className="card-edit" onClick={onEdit}>
            Edit
          </button>
          {bridge.reveal ? (
            <button
              type="button"
              className="card-reveal"
              disabled={project.missing}
              onClick={() => bridge.reveal?.(project.path)}
              title="Reveal in file manager"
            >
              Reveal
            </button>
          ) : null}
          <button type="button" className="card-archive" onClick={onArchive}>
            {project.archived ? "Unarchive" : "Archive"}
          </button>
          <button type="button" className="card-forget" onClick={onRemove} title="Remove this project">
            Remove
          </button>
        </div>
      )}
    </article>
  );
}
