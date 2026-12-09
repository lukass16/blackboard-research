import type { Harness, KeyStatus, LoginStatus } from "@lilac/core/protocol";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { Core } from "./core";

/** Sidebar and Settings: plan login, API key fallback, or missing credentials. */
export type AgentAuthKind = "plan" | "key" | "absent" | "none";

export type AgentAuthStatus = { kind: AgentAuthKind; text: string };

const KEY_PROVIDER: Record<"claude" | "codex", string> = {
  claude: "anthropic",
  codex: "openai",
};

export const PLAN_LOGIN_POLL_MS = 2000;
export const PLAN_LOGIN_POLL_CAP = 90;

/** What Log in does. The token stays in the official CLI. */
export const PLAN_LOGIN_HINT =
  "Log in opens the Terminal and runs the official CLI. Sign in in the browser; status updates on its own. This app never reads the token.";

export function planLabel(harness: "claude" | "codex"): string {
  return harness === "claude" ? "Claude Code" : "Codex";
}

export function loginConfirmation(harness: "claude" | "codex"): string {
  const plan = harness === "claude" ? "Claude plan" : "ChatGPT plan";
  return `Logged in with your ${plan}`;
}

/** Roster harness → CLI probe id. OpenCode has no plan login. */
export function rosterPlanHarness(harness: Harness): "claude" | "codex" | null {
  if (harness === "claude-code") return "claude";
  if (harness === "codex") return "codex";
  return null;
}

/** User-facing phrase for tooltips and Settings. Never includes a token or email. */
export function agentAuthStatus(
  planHarness: "claude" | "codex",
  logins: LoginStatus[] | undefined,
  keys: KeyStatus[] | undefined,
): AgentAuthStatus {
  const label = planLabel(planHarness);
  const login = logins?.find((row) => row.harness === planHarness);
  if (!login) return { kind: "absent", text: `${label}: …` };
  if (login.state === "plan") {
    const plan = planHarness === "claude" ? "Claude plan" : "ChatGPT plan";
    return { kind: "plan", text: `${label}: logged in with your ${plan}` };
  }
  const provider = KEY_PROVIDER[planHarness];
  const key = keys?.find((row) => row.provider === provider);
  if (key?.source) {
    const name = provider === "anthropic" ? "Anthropic" : "OpenAI";
    return { kind: "key", text: `${label}: using ${name} API key` };
  }
  if (login.detail === "CLI not found") {
    return { kind: "absent", text: `${label}: CLI not found — log in or add an API key` };
  }
  return { kind: "absent", text: `${label}: not logged in` };
}

/**
 * After `logins/start`, the shell may stay open so `logins/exited` is late or missing.
 * Poll the probe until the CLI reports a plan login or the cap is hit.
 */
export async function pollUntilPlanLogin(
  probe: () => Promise<LoginStatus[]>,
  harness: "claude" | "codex",
  options?: {
    intervalMs?: number;
    maxAttempts?: number;
    wait?: (ms: number) => Promise<void>;
  },
): Promise<boolean> {
  const intervalMs = options?.intervalMs ?? PLAN_LOGIN_POLL_MS;
  const maxAttempts = options?.maxAttempts ?? PLAN_LOGIN_POLL_CAP;
  const wait = options?.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const logins = await probe();
    if (logins.find((row) => row.harness === harness)?.state === "plan") return true;
    if (attempt + 1 < maxAttempts) await wait(intervalMs);
  }
  return false;
}

type PlanLoginContextValue = {
  logins: LoginStatus[] | undefined;
  keys: KeyStatus[] | undefined;
  error: string | undefined;
  confirmations: Partial<Record<"claude" | "codex", string>>;
  refresh: () => void;
  setError: (message: string | undefined) => void;
  watchAfterLogin: (harness: "claude" | "codex") => void;
};

const PlanLoginContext = createContext<PlanLoginContextValue | null>(null);

/** One shared probe for channel, sidebar, and Settings so a login flip updates every surface. */
export function PlanLoginProvider({ core, children }: { core?: Core; children: ReactNode }) {
  const [logins, setLogins] = useState<LoginStatus[]>();
  const [keys, setKeys] = useState<KeyStatus[]>();
  const [error, setError] = useState<string>();
  const [confirmations, setConfirmations] = useState<Partial<Record<"claude" | "codex", string>>>({});
  const watching = useRef(new Set<"claude" | "codex">());
  const pollGeneration = useRef(0);

  const refresh = useCallback(() => {
    if (!core) return;
    void core
      .call("logins/status")
      .then(setLogins)
      .catch((reason: Error) => setError(reason.message));
    void core
      .call("keys/status")
      .then(setKeys)
      .catch((reason: Error) => setError(reason.message));
  }, [core]);

  const notePlanLogin = useCallback((harness: "claude" | "codex") => {
    setConfirmations((current) => ({ ...current, [harness]: loginConfirmation(harness) }));
    window.setTimeout(() => {
      setConfirmations((current) => {
        const { [harness]: _drop, ...rest } = current;
        return rest;
      });
    }, 8000);
  }, []);

  const watchAfterLogin = useCallback(
    (harness: "claude" | "codex") => {
      if (!core || watching.current.has(harness)) return;
      watching.current.add(harness);
      const generation = ++pollGeneration.current;
      void (async () => {
        try {
          const ok = await pollUntilPlanLogin(() => core.call("logins/status"), harness);
          if (generation !== pollGeneration.current) return;
          refresh();
          if (ok) notePlanLogin(harness);
        } finally {
          watching.current.delete(harness);
        }
      })();
    },
    [core, refresh, notePlanLogin],
  );

  useEffect(() => {
    if (!core) return;
    refresh();
    const offExit = core.on("logins/exited", ({ harness }) => {
      refresh();
      watchAfterLogin(harness);
    });
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      offExit();
      window.removeEventListener("focus", onFocus);
    };
  }, [core, refresh, watchAfterLogin]);

  return (
    <PlanLoginContext.Provider
      value={{ logins, keys, error, confirmations, refresh, setError, watchAfterLogin }}
    >
      {children}
    </PlanLoginContext.Provider>
  );
}

export function usePlanLogin(): PlanLoginContextValue {
  const value = useContext(PlanLoginContext);
  if (!value) throw new Error("PlanLoginProvider is missing");
  return value;
}

/** The edit modal can render before Settings has mounted the provider. */
export function useOptionalPlanLogin(): PlanLoginContextValue | null {
  return useContext(PlanLoginContext);
}

const watchAfterLoginRef: { current?: (harness: "claude" | "codex") => void } = {};

/** Wires `watchAfterLogin` for `App` without lifting the whole tree into a child component. */
export function PlanLoginBridge() {
  const { watchAfterLogin } = usePlanLogin();
  watchAfterLoginRef.current = watchAfterLogin;
  return null;
}

export function triggerLoginWatch(harness: "claude" | "codex") {
  watchAfterLoginRef.current?.(harness);
}

/** @deprecated Prefer `usePlanLogin`; kept for call sites that only need logins. */
export function usePlanLogins(_core?: Core) {
  const { logins, error, refresh, setError } = usePlanLogin();
  return { logins, error, refresh, setError };
}

/** Shared plan logins and API key sources for sidebar and Settings rows. */
export function useAgentAuth(_core?: Core) {
  const { logins, keys, error, refresh, setError } = usePlanLogin();
  return { logins, keys, error, refresh, setError };
}

/** Colored dot or check; absent state opens the official CLI login in the terminal. */
export function LoginIndicator({
  auth,
  onLogin,
  tooltip = false,
}: {
  auth: AgentAuthStatus;
  onLogin?: () => void;
  /** A parent shows the label in a Tooltip, so the native `title` would show it twice. */
  tooltip?: boolean;
}) {
  if (auth.kind === "none") return null;
  const title = tooltip ? undefined : auth.text;
  if (auth.kind === "absent" && onLogin) {
    return (
      <button
        type="button"
        className={`login-indicator ${auth.kind}`}
        aria-label={auth.text}
        onClick={(event) => {
          event.stopPropagation();
          onLogin();
        }}
      />
    );
  }
  return (
    <span className={`login-indicator ${auth.kind}`} title={title}>
      {auth.kind === "plan" ? "✓" : null}
    </span>
  );
}

/**
 * Which CLIs still need a subscription login.
 * An empty roster is the add-agent state, so both CLIs are offered. Otherwise only members on the roster.
 */
export function loginsToOffer(
  members: { harness: "claude-code" | "codex" | "opencode" }[],
  logins: LoginStatus[] | undefined,
  keys?: KeyStatus[],
): Array<"claude" | "codex"> {
  if (!logins) return [];
  const wanted = new Set<"claude" | "codex">();
  if (members.length === 0) {
    wanted.add("claude");
    wanted.add("codex");
  } else {
    for (const member of members) {
      if (member.harness === "claude-code") wanted.add("claude");
      else if (member.harness === "codex") wanted.add("codex");
    }
  }
  return (["claude", "codex"] as const).filter(
    (harness) => wanted.has(harness) && agentAuthStatus(harness, logins, keys).kind === "absent",
  );
}

/** Start the official login in the terminal, then show that tab. The core returns an id, never a token. */
export async function beginPlanLogin(
  core: Core,
  harness: "claude" | "codex",
  adopt: (terminalId: string) => void,
  openTerminal: () => void,
) {
  const { id } = await core.call("logins/start", { harness });
  adopt(id);
  openTerminal();
}

/** Log in buttons for an empty channel. Hidden once every relevant CLI is on a plan. */
export function PlanLoginPrompt({
  harnesses,
  confirmations,
  onLogin,
  onRefresh,
}: {
  harnesses: Array<"claude" | "codex">;
  confirmations?: Partial<Record<"claude" | "codex", string>>;
  onLogin: (harness: "claude" | "codex") => void;
  onRefresh: () => void;
}) {
  const confirmLines = (["claude", "codex"] as const).filter((harness) => confirmations?.[harness]);
  if (harnesses.length === 0 && confirmLines.length === 0) return null;
  return (
    <div className="plan-login">
      {confirmLines.map((harness) => (
        <p key={harness} className="plan-login-confirm">
          {confirmations?.[harness]}
        </p>
      ))}
      {harnesses.length > 0 ? (
        <div className="plan-login-actions">
          {harnesses.map((harness) => (
            <button
              key={harness}
              type="button"
              className="settings-action plan-login-start"
              onClick={() => onLogin(harness)}
            >
              Log in to {planLabel(harness)}
            </button>
          ))}
          <button type="button" className="settings-action" onClick={onRefresh}>
            Refresh
          </button>
        </div>
      ) : null}
      {harnesses.length > 0 ? <p className="plan-login-hint">{PLAN_LOGIN_HINT}</p> : null}
    </div>
  );
}

/** Empty channel: probe status, poll after login, and re-probe on marker, focus, or Refresh. */
export function ChannelLogin({
  members,
  onLogin,
}: {
  core?: Core;
  members: { harness: "claude-code" | "codex" | "opencode" }[];
  onLogin?: (harness: "claude" | "codex") => Promise<void> | void;
}) {
  const { logins, keys, confirmations, error, refresh, setError } = usePlanLogin();

  return (
    <>
      <PlanLoginPrompt
        harnesses={loginsToOffer(members, logins, keys)}
        confirmations={confirmations}
        onLogin={(harness) => {
          setError(undefined);
          void Promise.resolve(onLogin?.(harness)).catch((reason: Error) => setError(reason.message));
        }}
        onRefresh={refresh}
      />
      {error ? <p className="plan-login-hint">{error}</p> : null}
    </>
  );
}
