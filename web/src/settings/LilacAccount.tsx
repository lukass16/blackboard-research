import { type FormEvent, useCallback, useEffect, useState } from "react";
import type { Bridge } from "../home/bridge";

/**
 * The Lilac account: sign in with a short code approved in the browser. Signing in is what lets this app
 * reach your other machines (Environments) and open projects that run there. Desktop only; the machine
 * token stays in the shell. The server address is for a lab that runs its own.
 */
export function LilacAccount({ bridge }: { bridge: Bridge }) {
  const [account, setAccount] = useState<{ server: string; signedIn: boolean }>();
  const [code, setCode] = useState<{ userCode?: string; verificationUrl?: string }>();
  const [error, setError] = useState<string>();
  const [editingServer, setEditingServer] = useState(false);

  const reload = useCallback(async () => setAccount(await bridge.account?.()), [bridge]);
  useEffect(() => void reload(), [reload]);

  async function signIn() {
    setError(undefined);
    const started = await bridge.signIn?.();
    if (started?.error) return setError(started.error);
    setCode(started);
    const done = await bridge.signInWait?.();
    setCode(undefined);
    setError(done?.error);
    await reload();
  }

  async function signOut() {
    setError((await bridge.signOut?.())?.error);
    await reload();
  }

  const saveServer = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get("server")?.toString().trim();
    setEditingServer(false);
    setError((await bridge.setServer?.(value || undefined))?.error);
    await reload();
  };

  if (!account) return null;
  return (
    <section className="lilac-account" aria-label="Lilac account">
      <p className="settings-note">
        Signing in lets this app reach your other machines (Environments) and open projects that run there.
      </p>
      {code ? (
        <>
          <p className="env-code">{code.userCode}</p>
          <p className="settings-hint">
            Approve this code in the browser.{" "}
            <a href={code.verificationUrl} target="_blank" rel="noreferrer">
              Open the page again
            </a>
          </p>
        </>
      ) : (
        <div className="settings-field">
          <span>{account.signedIn ? "Signed in" : "Not signed in"}</span>
          <div className="segmented">
            <button type="button" onClick={account.signedIn ? signOut : signIn}>
              {account.signedIn ? "Sign out" : "Sign in"}
            </button>
          </div>
        </div>
      )}
      <div className="settings-field">
        <span>Server</span>
        {editingServer ? (
          <form onSubmit={saveServer}>
            <input
              name="server"
              ref={(input) => input?.focus()}
              defaultValue={account.server}
              aria-label="Server address"
              onBlur={() => setEditingServer(false)}
            />
          </form>
        ) : (
          <button type="button" className="env-link" onClick={() => setEditingServer(true)}>
            {account.server}
          </button>
        )}
      </div>
      {error ? <p className="settings-hint">{error}</p> : null}
    </section>
  );
}
