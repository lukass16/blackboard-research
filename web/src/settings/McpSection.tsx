import { MCP_PRESETS, type McpPreset, secretRef } from "@lilac/core/mcp-presets";
import type { McpScope, McpServerInfo, McpSignIn } from "@lilac/core/protocol";
import { useCallback, useEffect, useState } from "react";
import type { Core } from "../core";
import { Tooltip } from "../shell/Tooltip";
import { McpForm } from "./McpForm";
import { McpLogo } from "./McpLogo";
import {
  authState,
  type Draft,
  draftFrom,
  draftFromPreset,
  emptyDraft,
  type Probe,
  serverStatus,
} from "./mcp-drafts";

type Listed = { servers: McpServerInfo[]; agents: string[]; presets: McpPreset[] };

const GROUPS: Array<{ id: McpPreset["group"]; label: string }> = [
  { id: "work", label: "Work" },
  { id: "research", label: "Research" },
  { id: "basics", label: "Basics" },
];

const HARNESSES: Array<{ id: McpSignIn; label: string }> = [
  { id: "claude", label: "Claude" },
  { id: "codex", label: "Codex" },
  { id: "opencode", label: "OpenCode" },
];

/**
 * Plugins: what each connected one is, and whether it works. Every agent gets every connected plugin.
 * A token is saved with the other keys. The server row only stores a `${NAME}` reference.
 */
export function McpSection({
  core,
  onSignIn,
  initial,
}: {
  core?: Core;
  onSignIn?: (name: string, scope: McpScope, harness: McpSignIn) => Promise<void>;
  initial?: Listed;
}) {
  const [listed, setListed] = useState<Listed>(
    initial ?? { servers: [], agents: [], presets: [...MCP_PRESETS] },
  );
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string>();
  const [probes, setProbes] = useState<Record<string, Probe>>({});
  // Which card is confirming a removal or showing sign-in choices, and the catalog entry behind the open form.
  const [removing, setRemoving] = useState<string>();
  const [signInOpen, setSignInOpen] = useState<string>();
  const [formPreset, setFormPreset] = useState<McpPreset>();

  const refresh = useCallback(() => core?.call("mcp/list").then(setListed), [core]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const save = (next: Draft) => {
    if (!core) return;
    setError(undefined);
    const secretName = next.secretName.trim();
    const secret = next.secretValue.trim();
    const ref = secretName ? secretRef(secretName) : "";
    const env = { ...(next.env ?? {}) };
    const headers = { ...(next.headers ?? {}) };
    // A token name becomes a reference. The value goes to the key store, not this draft.
    if (ref && next.transport === "stdio" && !Object.values(env).some((value) => value.includes(ref))) {
      env[secretName] = ref;
    }
    if (ref && next.transport !== "stdio" && !Object.values(headers).some((value) => value.includes(ref))) {
      headers.Authorization = `Bearer ${ref}`;
    }
    const store =
      secret && secretName
        ? core.call("keys/set", { provider: secretName, key: secret })
        : Promise.resolve(null);
    store
      .then(() =>
        core.call("mcp/save", {
          name: next.name.trim(),
          scope: next.scope,
          enabled: next.enabled,
          transport: next.transport,
          command: next.command,
          args: next.args,
          url: next.url,
          env,
          headers,
          agents: next.agents,
        }),
      )
      .then((result) => {
        setListed((current) => ({ ...current, servers: result.servers }));
        setDraft(null);
      })
      .catch((reason: Error) => setError(reason.message));
  };

  if (!core && !initial) {
    return <p className="settings-note">Open a project to add plugins.</p>;
  }

  const connected = new Set(listed.servers.map((server) => server.name));
  const probe = (server: McpServerInfo) => {
    const key = `${server.scope}:${server.name}`;
    setProbes((current) => ({ ...current, [key]: "checking" }));
    void core
      ?.call("mcp/test", { name: server.name, scope: server.scope })
      .then((result) => setProbes((current) => ({ ...current, [key]: result })))
      .catch((reason: Error) =>
        setProbes((current) => ({ ...current, [key]: { ok: false, tools: [], message: reason.message } })),
      );
  };
  const openForm = (next: Draft, preset?: McpPreset) => {
    setFormPreset(preset);
    setDraft(next);
  };

  return (
    <>
      <p className="settings-note">
        Plugins give your agents extra tools, like GitHub, Notion or paper search.
      </p>

      {listed.servers.length > 0 ? (
        <ul className="mcp-cards">
          {listed.servers.map((server) => {
            const key = `${server.scope}:${server.name}`;
            const preset = listed.presets.find((entry) => entry.id === server.name);
            const result = probes[key];
            const status = serverStatus(server, result);
            const auth = authState(server, result);
            // Token plugins sign in through their edit form. Browser sign-in goes through an agent harness.
            const tokenBased = server.secrets.length > 0;
            return (
              <li key={key} className={`mcp-card${server.enabled ? "" : " off"}`}>
                <McpLogo id={preset?.id ?? (server.transport === "stdio" ? "command" : "url")} />
                <div className="mcp-card-main">
                  <div className="mcp-card-head">
                    <strong>{preset?.label ?? server.name}</strong>
                    <span className={`mcp-status ${status.tone}`}>{status.label}</span>
                    {auth ? (
                      <span className={`mcp-status ${auth === "in" ? "ok" : "warn"}`}>
                        {auth === "in" ? "Signed in" : "Signed out"}
                      </span>
                    ) : null}
                  </div>
                  <p className="mcp-sub">
                    {preset?.summary ?? (server.transport === "stdio" ? server.command : server.url)}
                    {server.scope === "user" ? " · All projects" : ""}
                  </p>
                  {server.note ? <p className="mcp-quiet">{server.note}</p> : null}
                  {signInOpen === key ? (
                    <div className="mcp-actions">
                      <span className="mcp-quiet">Sign in through</span>
                      {HARNESSES.map((harness) => (
                        <button
                          key={harness.id}
                          type="button"
                          className="settings-action"
                          onClick={() => {
                            setSignInOpen(undefined);
                            void onSignIn?.(server.name, server.scope, harness.id).catch((reason: Error) =>
                              setError(reason.message),
                            );
                          }}
                        >
                          {harness.label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
                <Tooltip
                  label={
                    server.enabled
                      ? "Agents can use this plugin. Turn off to hide it from them."
                      : "Hidden from agents. Turn on to let them use it."
                  }
                  place="end"
                >
                  <button
                    type="button"
                    role="switch"
                    className="mcp-switch"
                    aria-checked={server.enabled}
                    onClick={() => save(draftFrom(server, !server.enabled))}
                  >
                    <span>{server.enabled ? "Enabled" : "Disabled"}</span>
                    <span className="mcp-switch-track" aria-hidden="true" />
                  </button>
                </Tooltip>
                <div className="mcp-card-actions">
                  {auth === "out" ? (
                    <button
                      type="button"
                      className="settings-action primary"
                      onClick={() =>
                        tokenBased
                          ? openForm(draftFrom(server, server.enabled), preset)
                          : setSignInOpen(signInOpen === key ? undefined : key)
                      }
                    >
                      Sign in
                    </button>
                  ) : null}
                  {auth === "in" && tokenBased ? (
                    <button
                      type="button"
                      className="mcp-link"
                      onClick={() => {
                        void Promise.all(
                          server.secrets.map((secret) =>
                            core?.call("keys/set", { provider: secret.name, key: null }),
                          ),
                        )
                          .then(() => refresh())
                          .catch((reason: Error) => setError(reason.message));
                      }}
                    >
                      Sign out
                    </button>
                  ) : null}
                  {removing === key ? (
                    <>
                      <span className="mcp-quiet">Remove this plugin?</span>
                      <button
                        type="button"
                        className="mcp-link danger"
                        onClick={() => {
                          setRemoving(undefined);
                          void core
                            ?.call("mcp/remove", { name: server.name, scope: server.scope })
                            .then((result) =>
                              setListed((current) => ({ ...current, servers: result.servers })),
                            )
                            .catch((reason: Error) => setError(reason.message));
                        }}
                      >
                        Remove
                      </button>
                      <button type="button" className="mcp-link" onClick={() => setRemoving(undefined)}>
                        Keep
                      </button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="mcp-link" onClick={() => probe(server)}>
                        Test
                      </button>
                      <button
                        type="button"
                        className="mcp-link"
                        onClick={() => openForm(draftFrom(server, server.enabled), preset)}
                      >
                        Edit
                      </button>
                      <button type="button" className="mcp-link" onClick={() => setRemoving(key)}>
                        Remove
                      </button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mcp-empty">Nothing connected yet. Pick a plugin below.</p>
      )}

      {draft ? (
        <McpForm
          draft={draft}
          title={formPreset?.label ?? (draft.name || "Custom plugin")}
          logoId={formPreset?.id ?? (draft.transport === "stdio" ? "command" : "url")}
          custom={!formPreset}
          withToken={Boolean(draft.secretName) || !formPreset}
          onChange={setDraft}
          onCancel={() => setDraft(null)}
          onSave={() => save(draft)}
        />
      ) : (
        <>
          <h4 className="mcp-heading">Add a plugin</h4>
          {GROUPS.map((group) => {
            const entries = listed.presets.filter(
              (preset) => preset.group === group.id && !connected.has(preset.id),
            );
            return entries.length > 0 ? (
              <section key={group.id} className="mcp-group">
                <h5>{group.label}</h5>
                <div className="mcp-catalog">
                  {entries.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="mcp-tile"
                      onClick={() => openForm(draftFromPreset(preset), preset)}
                    >
                      <McpLogo id={preset.id} />
                      <span className="mcp-tile-text">
                        <strong>{preset.label}</strong>
                        <span>{preset.summary}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            ) : null;
          })}
          <section className="mcp-group">
            <h5>Your own</h5>
            <div className="mcp-catalog">
              <button type="button" className="mcp-tile" onClick={() => openForm(emptyDraft("stdio"))}>
                <McpLogo id="command" />
                <span className="mcp-tile-text">
                  <strong>Custom command</strong>
                  <span>Run a program on this computer</span>
                </span>
              </button>
              <button type="button" className="mcp-tile" onClick={() => openForm(emptyDraft("http"))}>
                <McpLogo id="url" />
                <span className="mcp-tile-text">
                  <strong>Custom URL</strong>
                  <span>Connect to a hosted plugin</span>
                </span>
              </button>
            </div>
          </section>
        </>
      )}
      {error ? <p className="settings-hint">{error}</p> : null}
    </>
  );
}
