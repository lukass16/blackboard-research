import type { LinkInfo } from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import type { Core } from "../core";

// What each link's state reads as, beside its title.
const STATUS: Record<LinkInfo["state"], string> = {
  new: "not fetched",
  fetching: "fetching…",
  cached: "cached",
  error: "failed",
};

/**
 * The project's linked sources (`[context] links` in `lilac.toml`): websites, arXiv papers, DOIs. Each is
 * fetched and cached as Markdown, and agents are told where to read it. A thin view over `context/links/*`.
 */
export function ContextSection({ core }: { core?: Core }) {
  const [links, setLinks] = useState<LinkInfo[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string>();

  // The core pushes the whole list each time a fetch starts or finishes.
  useEffect(() => {
    void core?.call("context/links/list").then(setLinks);
    return core?.on("context/links/updated", setLinks);
  }, [core]);

  const run = (request: Promise<LinkInfo[]> | undefined) => {
    setError(undefined);
    request?.then(setLinks).catch((reason: Error) => setError(reason.message));
  };

  return (
    <>
      <p className="settings-note">
        Links outside the project folder that belong to its context. Each is fetched, cached as Markdown in{" "}
        <code>.lilac/graphs/library/</code>, and listed for agents. Saved under <code>[context] links</code>{" "}
        in <code>lilac.toml</code>.
      </p>
      <form
        className="settings-row"
        onSubmit={(event) => {
          event.preventDefault();
          if (!draft.trim()) return;
          run(core?.call("context/links/add", { url: draft.trim() }));
          setDraft("");
        }}
      >
        <input
          className="settings-input"
          placeholder="https://…, arxiv:2105.01234, or doi:10.…"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" className="settings-action" disabled={!draft.trim()}>
          Add
        </button>
        <button
          type="button"
          className="settings-action"
          disabled={links.length === 0}
          onClick={() => run(core?.call("context/links/refresh", {}))}
        >
          Refresh all
        </button>
      </form>
      {error ? <p className="settings-hint">{error}</p> : null}
      <p className="settings-hint">
        A site outside the network allowlist asks for approval in the agent pane, so close this window to
        answer.
      </p>
      <ul className="settings-list">
        {links.map((link) => (
          <li key={link.url} className="settings-item">
            <span>
              {link.title ?? link.url}
              <br />
              <code>{link.url}</code>
              {link.error ? <p className="settings-hint">{link.error}</p> : null}
            </span>
            <span className="settings-row">
              <code>{STATUS[link.state]}</code>
              <button
                type="button"
                className="settings-action"
                onClick={() => run(core?.call("context/links/refresh", { url: link.url }))}
              >
                Refresh
              </button>
              <button
                type="button"
                className="settings-action"
                aria-label={`Remove ${link.url}`}
                onClick={() => run(core?.call("context/links/remove", { url: link.url }))}
              >
                Remove
              </button>
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
