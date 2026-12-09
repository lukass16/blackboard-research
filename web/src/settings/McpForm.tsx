import { McpLogo } from "./McpLogo";
import type { Draft } from "./mcp-drafts";

/** Add or edit one plugin. A catalog plugin is just its logo, any credential it needs, and Connect. */
export function McpForm({
  draft,
  title,
  logoId,
  custom,
  withToken,
  onChange,
  onCancel,
  onSave,
}: {
  draft: Draft;
  title: string;
  logoId: string;
  /** A custom plugin shows its technical fields. A catalog one shows only what it needs. */
  custom: boolean;
  /** A token box, for plugins that need one and for custom ones. */
  withToken: boolean;
  onChange: (draft: Draft) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const patch = (part: Partial<Draft>) => onChange({ ...draft, ...part });
  const split = (text: string) =>
    text
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);

  return (
    <form
      className="mcp-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <header className="mcp-form-head">
        <McpLogo id={logoId} />
        <h4>{title}</h4>
      </header>

      {custom ? (
        <>
          <label className="mcp-field">
            <span>Name</span>
            <input
              className="settings-input"
              value={draft.name}
              aria-label="Server name"
              onChange={(event) => patch({ name: event.target.value })}
            />
          </label>

          {draft.transport === "stdio" ? (
            <>
              <label className="mcp-field">
                <span>Command</span>
                <input
                  className="settings-input"
                  value={draft.command ?? ""}
                  aria-label="Command"
                  onChange={(event) => patch({ command: event.target.value })}
                />
              </label>
              <label className="mcp-field">
                <span>Arguments</span>
                <input
                  className="settings-input"
                  aria-label="Arguments"
                  value={(draft.args ?? []).join(", ")}
                  onChange={(event) => patch({ args: split(event.target.value) })}
                />
              </label>
            </>
          ) : (
            <>
              <label className="mcp-field">
                <span>Web address</span>
                <input
                  className="settings-input"
                  aria-label="Server URL"
                  value={draft.url ?? ""}
                  onChange={(event) => patch({ url: event.target.value })}
                />
              </label>
              <div className="mcp-field">
                <span>Connection</span>
                <div className="segmented">
                  {(["http", "sse"] as const).map((transport) => (
                    <button
                      key={transport}
                      type="button"
                      className={draft.transport === transport ? "active" : ""}
                      onClick={() => patch({ transport })}
                    >
                      {transport === "http" ? "Standard" : "Older (SSE)"}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </>
      ) : (
        <p className="mcp-quiet">
          {draft.transport === "stdio"
            ? "Runs on this computer. Nothing to sign in to."
            : withToken
              ? "Needs a token."
              : "You sign in the first time an agent uses it."}
        </p>
      )}

      {withToken ? (
        <>
          <label className="mcp-field">
            <span>Token name</span>
            <input
              className="settings-input"
              aria-label="Token name"
              placeholder="GITHUB_MCP_TOKEN"
              value={draft.secretName}
              onChange={(event) => patch({ secretName: event.target.value.toUpperCase() })}
            />
          </label>
          <label className="mcp-field">
            <span>Token</span>
            <input
              className="settings-input"
              type="password"
              autoComplete="off"
              aria-label="Token"
              placeholder="Stored with your keys"
              value={draft.secretValue}
              onChange={(event) => patch({ secretValue: event.target.value })}
            />
          </label>
        </>
      ) : null}

      <div className="mcp-actions">
        <button type="submit" className="settings-action primary">
          Connect
        </button>
        <button type="button" className="settings-action" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
