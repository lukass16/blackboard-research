import { LoginIndicator } from "../plan-login";
import type { AccountRow } from "./accounts";

/**
 * Sign-in rows shared by Settings → Accounts and the edit-agent modal.
 * Log in is only offered for a CLI harness that the probe (or the catalog) says is absent.
 */
export function AccountStatus({
  rows,
  onLogin,
  onRefresh,
}: {
  rows: AccountRow[];
  onLogin?: (harness: "claude" | "codex") => void;
  onRefresh?: () => void;
}) {
  return (
    <>
      {rows.map((row) => {
        const login = row.login;
        const start = login ? () => onLogin?.(login) : undefined;
        return (
          <div key={row.id} className="settings-field">
            <span>{row.label}</span>
            <span className="settings-login">
              <LoginIndicator auth={{ kind: row.kind, text: row.text }} onLogin={start} />
              <code>{row.text}</code>
              {start ? (
                <button type="button" className="settings-action" onClick={start}>
                  Log in
                </button>
              ) : null}
            </span>
          </div>
        );
      })}
      {onRefresh ? (
        <div className="settings-field">
          <span>Login status</span>
          <button type="button" className="settings-action" onClick={onRefresh}>
            Refresh
          </button>
        </div>
      ) : null}
    </>
  );
}
