import type { Methods } from "@lilac/core/protocol";
import { type ReactNode, useEffect, useState } from "react";
import type { Core } from "../core";
import { BackButton } from "../shell/BackButton";
import { AccessSection } from "./AccessSection";
import { AccountsSection } from "./AccountsSection";
import { ContextSection } from "./ContextSection";
import { McpSection } from "./McpSection";
import { PermissionLevelField } from "./PermissionLevelField";
import { NOTE_FONTS, type Prefs, READING_FONTS } from "./prefs";
import { SkillsSection } from "./SkillsSection";
import { SyncSection } from "./SyncSection";

type Settings = Methods["settings/read"]["result"];

/** Sections a caller can open directly. The composer mark uses `general`. The edit modal uses `accounts`. */
export type SettingsSectionId = "general" | "context" | "accounts" | "mcp" | "skills";

/** `?settings=accounts` opens that section. `focus=permission` scrolls the access level into view. */
export function settingsLinkFromSearch(
  search: string,
): { section: SettingsSectionId; focus?: "permission" } | null {
  const params = new URLSearchParams(search);
  const section = params.get("settings");
  if (
    section !== "general" &&
    section !== "context" &&
    section !== "accounts" &&
    section !== "mcp" &&
    section !== "skills"
  )
    return null;
  return params.get("focus") === "permission" ? { section, focus: "permission" } : { section };
}

/**
 * Settings sections. General is how the app behaves, including permission level.
 * Context is linked sources. Accounts is sign-in and keys. MCP servers are plugins.
 * Skills are procedures an agent can be given.
 * An agent's model lives on that agent.
 */
export function SettingsWindow({
  core,
  prefs,
  onPrefs,
  onShowGuide,
  onClose,
  onLogin,
  onSignIn,
  onResetLayout,
  section: initialSection = "general",
  focus,
}: {
  core?: Core;
  prefs: Prefs;
  onPrefs: (patch: Partial<Prefs>) => void;
  onShowGuide: () => void;
  onClose: () => void;
  onLogin?: (harness: "claude" | "codex") => Promise<void> | void;
  /** Open the project terminal on a harness MCP sign-in command. */
  onSignIn?: (
    name: string,
    scope: "user" | "project",
    harness: "claude" | "codex" | "opencode",
  ) => Promise<void>;
  onResetLayout?: () => void;
  /** Which section is showing when the window opens. */
  section?: SettingsSectionId;
  /** Scroll the permission control into view. The composer mark sets this. */
  focus?: "permission";
}) {
  const [section, setSection] = useState<SettingsSectionId | "network">(initialSection);
  const [settings, setSettings] = useState<Settings>();

  // Network is the only settings/read consumer left. Agents are the roster, not this list.
  useEffect(() => {
    if (!prefs.experimental) return;
    void core?.call("settings/read").then(setSettings);
  }, [core, prefs.experimental]);

  useEffect(() => {
    if (focus !== "permission") return;
    document.getElementById("permission-level")?.scrollIntoView();
  }, [focus]);

  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);

  // To add a section, add a row here. Accounts lives in its own file for that reason.
  const sections: Array<{ id: SettingsSectionId | "network"; label: string; body: ReactNode }> = [
    {
      id: "general",
      label: "General",
      body: (
        <GeneralSection
          core={core}
          prefs={prefs}
          onPrefs={onPrefs}
          onShowGuide={onShowGuide}
          onResetLayout={onResetLayout}
        />
      ),
    },
    { id: "context", label: "Context", body: <ContextSection core={core} /> },
    { id: "accounts", label: "Accounts", body: <AccountsSection core={core} onLogin={onLogin} /> },
    { id: "mcp", label: "MCP servers", body: <McpSection core={core} onSignIn={onSignIn} /> },
    { id: "skills", label: "Skills", body: <SkillsSection core={core} /> },
    // Read-only policy. Editing it is not built, so it stays with the other unfinished surfaces.
    ...(prefs.experimental
      ? [{ id: "network" as const, label: "Network", body: <NetworkSection network={settings?.network} /> }]
      : []),
  ];
  const current = sections.find((item) => item.id === section) ?? sections[0];

  return (
    // Escape closes it (handled on window); a click on the dimmed backdrop does too.
    // biome-ignore lint/a11y/noStaticElementInteractions: a dimmed backdrop; Escape is the keyboard path
    <div
      className="settings-backdrop"
      role="presentation"
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="settings-window" role="dialog" aria-modal="true" aria-label="Settings">
        <nav className="settings-nav">
          <BackButton onBack={onClose} />
          <h2>Settings</h2>
          {sections.map((item) => (
            <button
              key={item.id}
              type="button"
              className={item.id === current?.id ? "row active" : "row"}
              onClick={() => setSection(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <div className="settings-body">
          <h3>{current?.label}</h3>
          {current?.body}
        </div>
      </div>
    </div>
  );
}

function GeneralSection({
  core,
  prefs,
  onPrefs: change,
  onShowGuide,
  onResetLayout,
}: {
  core?: Core;
  prefs: Prefs;
  onPrefs: (patch: Partial<Prefs>) => void;
  onShowGuide: () => void;
  onResetLayout?: () => void;
}) {
  return (
    <>
      <div className="settings-field">
        <span>Theme</span>
        <div className="segmented">
          {(["dark", "light"] as const).map((theme) => (
            <button
              key={theme}
              type="button"
              className={prefs.theme === theme ? "active" : ""}
              onClick={() => change({ theme })}
            >
              {theme === "dark" ? "Dark" : "Light"}
            </button>
          ))}
        </div>
      </div>
      <div className="settings-field">
        <span>Show actions by default</span>
        <div className="segmented">
          {([false, true] as const).map((on) => (
            <button
              key={String(on)}
              type="button"
              className={prefs.showActionsDefault === on ? "active" : ""}
              onClick={() => change({ showActionsDefault: on })}
            >
              {on ? "On" : "Off"}
            </button>
          ))}
        </div>
      </div>
      <p className="settings-note">
        In Chat view, tool and command cards stay behind an Actions chip unless this is on.
      </p>
      <div className="settings-field">
        <span>Notes font</span>
        <div className="segmented">
          {(Object.keys(NOTE_FONTS) as Prefs["noteFont"][]).map((font) => (
            <button
              key={font}
              type="button"
              className={prefs.noteFont === font ? "active" : ""}
              onClick={() => change({ noteFont: font })}
            >
              {NOTE_FONTS[font].label}
            </button>
          ))}
        </div>
      </div>
      <p className="settings-sample">The quick brown fox jumps over the lazy dog.</p>
      <div className="settings-field">
        <span>Reading font</span>
        <div className="segmented">
          {(Object.keys(READING_FONTS) as Prefs["readingFont"][]).map((font) => (
            <button
              key={font}
              type="button"
              className={prefs.readingFont === font ? "active" : ""}
              onClick={() => change({ readingFont: font })}
            >
              {READING_FONTS[font].label}
            </button>
          ))}
        </div>
      </div>
      <p className="settings-note">
        Artefacts, summaries, reviews and the Knowledge window. Buttons and labels stay sans.
      </p>
      <PermissionLevelField core={core} />
      <AccessSection core={core} />
      <SyncSection core={core} />
      <SaveTranscripts core={core} />
      <div className="settings-field">
        <span>Experimental views</span>
        <div className="segmented">
          {([false, true] as const).map((on) => (
            <button
              key={String(on)}
              type="button"
              className={prefs.experimental === on ? "active" : ""}
              onClick={() => change({ experimental: on })}
            >
              {on ? "On" : "Off"}
            </button>
          ))}
        </div>
      </div>
      <p className="settings-note">
        Shows unfinished features: runs, the knowledge graph, the research tree, questions, the project map,
        sources, note review, the skills list, network policy, and the echo agent.
      </p>
      <div className="settings-field">
        <span>Welcome guide</span>
        <div className="segmented">
          <button type="button" onClick={onShowGuide}>
            Show again
          </button>
        </div>
      </div>
      {onResetLayout ? (
        <div className="settings-field">
          <span>Workspace layout</span>
          <div className="segmented">
            <button type="button" onClick={onResetLayout}>
              Reset layout
            </button>
          </div>
        </div>
      ) : null}
      <p className="settings-note">
        Reset layout closes every window and restores the default Project and Agents panes.
      </p>
    </>
  );
}

/** One file per channel turn, for a run that stalls or fails. On in dev, off in a packaged app, until changed. */
function SaveTranscripts({ core }: { core?: Core }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    void core?.call("transcripts/read").then((status) => setOn(status.on));
  }, [core]);
  const choose = (value: boolean) => {
    if (!core || value === on) return;
    void core.call("transcripts/set", { on: value }).then((status) => setOn(status.on));
  };
  return (
    <>
      <div className="settings-field">
        <span>Save agent transcripts</span>
        <div className="segmented">
          {([false, true] as const).map((value) => (
            <button
              key={String(value)}
              type="button"
              className={on === value ? "active" : ""}
              onClick={() => choose(value)}
            >
              {value ? "On" : "Off"}
            </button>
          ))}
        </div>
      </div>
      <p className="settings-note">
        Writes each turn under .lilac/traces, with the prompt, tools, and timings. Keys are left out. On in
        dev, off in a packaged app, until you change it.
      </p>
    </>
  );
}

function NetworkSection({ network }: { network?: Settings["network"] }) {
  return (
    <>
      <p className="settings-note">
        What sandboxed agents and runs may reach. <code>off</code> means no sandbox, <code>ask</code> asks for
        every host, and <code>allowlist</code> lets the listed hosts through and asks for the rest. Set it
        under <code>[network]</code> in <code>lilac.toml</code>.
      </p>
      {network ? (
        <>
          <div className="settings-field">
            <span>Mode</span>
            <code>{network.mode}</code>
          </div>
          <ul className="settings-list">
            {network.allow.map((host) => (
              <li key={host} className="settings-item">
                <code>{host}</code>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  );
}
