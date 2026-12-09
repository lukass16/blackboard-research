import type { KeyStatus, SpendStatus } from "@lilac/core/protocol";
import { useCallback, useEffect, useState } from "react";
import type { Core } from "../core";
import { PLAN_LOGIN_HINT, usePlanLogin } from "../plan-login";
import { AccountStatus } from "./AccountStatus";
import { accountRows } from "./accounts";
import { LilacAccount } from "./LilacAccount";

/**
 * Sign-ins and keys. Models stay on the agent.
 * Keys are write-only: the core says where they come from, never what they are.
 */
export function AccountsSection({
  core,
  onLogin,
}: {
  core?: Core;
  onLogin?: (harness: "claude" | "codex") => Promise<void> | void;
}) {
  const { logins, keys, error, confirmations, refresh, setError } = usePlanLogin();
  // Saving or removing a key changes what the budget can read, so it bumps this counter.
  const [keyChanges, setKeyChanges] = useState(0);
  const onKeyChange = () => setKeyChanges((count) => count + 1);
  const needsLogin = accountRows(logins, keys).some((row) => row.login);
  return (
    <>
      {typeof window !== "undefined" && window.lilac?.account ? <LilacAccount bridge={window.lilac} /> : null}
      <p className="settings-note">
        Sign-ins and keys let an agent run, and the model is chosen on that agent.
      </p>
      <AccountStatus
        rows={accountRows(logins, keys)}
        onLogin={
          onLogin
            ? (harness) => {
                setError(undefined);
                void Promise.resolve(onLogin(harness)).catch((reason: Error) => setError(reason.message));
              }
            : undefined
        }
        onRefresh={refresh}
      />
      {(["claude", "codex"] as const)
        .filter((harness) => confirmations[harness])
        .map((harness) => (
          <p key={harness} className="settings-hint plan-login-confirm">
            {confirmations[harness]}
          </p>
        ))}
      {needsLogin ? <p className="settings-hint">{PLAN_LOGIN_HINT}</p> : null}
      {error ? <p className="settings-hint">{error}</p> : null}
      <KeyField
        core={core}
        provider="openrouter"
        label="OpenRouter key"
        placeholder="sk-or-..."
        onChange={onKeyChange}
      />
      <KeyField
        core={core}
        provider="anthropic"
        label="Anthropic key"
        placeholder="sk-ant-..."
        onChange={onKeyChange}
      />
      {/* Codex can run on this key when there is no ChatGPT login. */}
      <KeyField
        core={core}
        provider="openai"
        label="OpenAI key"
        placeholder="sk-..."
        onChange={onKeyChange}
      />
      <BudgetField key={keyChanges} core={core} />
    </>
  );
}

/** Where the key comes from, and a write-only box to save one in the app config folder. */
function KeyField({
  core,
  provider,
  label,
  placeholder,
  onChange,
}: {
  core?: Core;
  provider: string;
  label: string;
  placeholder: string;
  onChange: () => void;
}) {
  const [status, setStatus] = useState<KeyStatus>();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string>();

  const refresh = useCallback(
    () => core?.call("keys/status").then((all) => setStatus(all.find((item) => item.provider === provider))),
    [core, provider],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);

  // `null` removes the saved key. Either way the draft is dropped so the key never lingers on screen.
  const save = (key: string | null) => {
    setError(undefined);
    core
      ?.call("keys/set", { provider, key })
      .then(() => {
        setDraft("");
        onChange();
        return refresh();
      })
      .catch((reason: Error) => setError(reason.message));
  };

  const where =
    status?.source === "env"
      ? `Set in ${status.envVar}`
      : status?.source === "file"
        ? "Saved in the app config folder"
        : "Not set";
  return (
    <div className="settings-field stacked">
      <div className="settings-row">
        <span>{label}</span>
        <code>{where}</code>
      </div>
      <form
        className="settings-row"
        onSubmit={(event) => {
          event.preventDefault();
          if (draft.trim()) save(draft.trim());
        }}
      >
        {/* A password field with no autofill: the key is typed or pasted once and not shown again. */}
        <input
          className="settings-input"
          type="password"
          autoComplete="off"
          placeholder={placeholder}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" className="settings-action" disabled={!draft.trim()}>
          Save
        </button>
        {status?.source === "file" ? (
          <button type="button" className="settings-action" onClick={() => save(null)}>
            Remove
          </button>
        ) : null}
      </form>
      {status?.source === "env" ? (
        <p className="settings-hint">The environment variable wins over a saved key.</p>
      ) : null}
      {error ? <p className="settings-hint">{error}</p> : null}
    </div>
  );
}

/** What this project has spent through OpenRouter, against the optional budget cap. */
function BudgetField({ core }: { core?: Core }) {
  const [spend, setSpend] = useState<SpendStatus | null>();

  useEffect(() => {
    void core
      ?.call("budget/read")
      .then(setSpend)
      .catch(() => setSpend(null));
  }, [core]);

  const usd = (value: number) => `$${value.toFixed(value < 1 ? 4 : 2)}`;
  return (
    <div className="settings-field">
      <span>Budget</span>
      {spend ? (
        <code>
          {usd(spend.spentUsd)} spent
          {spend.maxUsd === undefined ? ", no cap" : ` of ${usd(spend.maxUsd)}`}
        </code>
      ) : (
        <code>{spend === undefined ? "…" : "needs a key"}</code>
      )}
    </div>
  );
}
