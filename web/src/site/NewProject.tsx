import { isCloneUrl } from "@lilac/core/remote-wire";
import { type FormEvent, useState } from "react";
import { Dialog } from "../home/Dialog";
import type { SiteBridge } from "./bridge";
import { newProjectHint } from "./environment-view";

/**
 * New project on an environment: one box that takes a name (creates) or a git URL (clones), like the
 * desktop's remote create. Success navigates to the new project; a failure stays here, in words.
 */
export function NewProject({
  bridge,
  environment,
  onClose,
}: {
  bridge: Pick<SiteBridge, "createRemote">;
  environment: { id: string; name: string };
  onClose: () => void;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const clone = isCloneUrl(value.trim());

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!value.trim() || busy) return;
    setBusy(true);
    setError(undefined);
    const outcome = await bridge.createRemote(environment.id, value);
    // On success the page has already navigated away.
    setError(outcome.error);
    setBusy(false);
  };

  return (
    <Dialog title="New project" onClose={onClose}>
      <form className="dialog-form" onSubmit={submit}>
        <label>
          <span>Name or git URL</span>
          <input
            ref={(input) => input?.focus()}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder="fiber-traps or https://github.com/me/repo.git"
          />
        </label>
        <p className="dialog-meta" aria-live="polite">
          {newProjectHint(value, environment.name, clone)}
        </p>
        {error ? (
          <p className="dialog-meta site-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="site-primary" disabled={busy || !value.trim()}>
            {busy ? "Working…" : clone ? "Clone" : "Create"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
