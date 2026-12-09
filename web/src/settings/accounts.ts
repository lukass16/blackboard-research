import type { Harness, KeyStatus, LoginStatus, ProviderReadiness } from "@lilac/core/protocol";
import { agentAuthStatus, planLabel, rosterPlanHarness } from "../plan-login";

/** One sign-in row. Claude Code and Codex can open a CLI login. OpenCode is a key. */
export type AccountId = "claude" | "codex" | "opencode";

export type AccountRow = {
  id: AccountId;
  label: string;
  kind: "plan" | "key" | "absent";
  text: string;
  /** Set only when Log in should start the official CLI. */
  login?: "claude" | "codex";
};

const LABEL: Record<AccountId, string> = {
  claude: "Claude Code",
  codex: "Codex",
  opencode: "Blackboard",
};

/**
 * Settings → Accounts. Three harnesses, from the shared login probe and key status.
 * A missing probe stays on "…" and does not offer Log in yet.
 */
export function accountRows(_logins: LoginStatus[] | undefined, keys: KeyStatus[] | undefined): AccountRow[] {
  return [opencodeRow(keys)];
}

/**
 * The edit modal's row for the harness on screen.
 * The catalog warning covers the first paint, before the probe returns.
 */
export function accountForHarness(
  harness: Harness,
  readiness: ProviderReadiness | undefined,
  label: string | undefined,
  logins: LoginStatus[] | undefined,
  keys: KeyStatus[] | undefined,
): AccountRow {
  const plan = rosterPlanHarness(harness);
  if (plan && logins) return planRow(plan, logins, keys);
  if (harness === "opencode") {
    return keys ? opencodeRow(keys) : catalogRow("opencode", LABEL.opencode, readiness);
  }
  const id: AccountId = plan ?? "opencode";
  return catalogRow(id, label ?? LABEL[id], readiness);
}

function planRow(
  id: "claude" | "codex",
  logins: LoginStatus[] | undefined,
  keys: KeyStatus[] | undefined,
): AccountRow {
  const auth = agentAuthStatus(id, logins, keys);
  const kind = auth.kind === "none" ? "absent" : auth.kind;
  return {
    id,
    label: planLabel(id),
    kind,
    text: auth.text,
    ...(logins && kind === "absent" ? { login: id } : {}),
  };
}

function opencodeRow(keys: KeyStatus[] | undefined): AccountRow {
  if (!keys) return { id: "opencode", label: LABEL.opencode, kind: "absent", text: "Blackboard: …" };
  const key = keys.find((row) => row.provider === "openrouter");
  if (key?.source) {
    return {
      id: "opencode",
      label: LABEL.opencode,
      kind: "key",
      text: "Blackboard: using OpenRouter API key",
    };
  }
  return {
    id: "opencode",
    label: LABEL.opencode,
    kind: "absent",
    text: "Blackboard: OpenRouter key is not set",
  };
}

/** Catalog readiness, used until `logins/status` and `keys/status` have answered. */
function catalogRow(id: AccountId, label: string, readiness: ProviderReadiness | undefined): AccountRow {
  const login = readiness?.fixes.find((fix) => fix.kind === "login");
  if (!readiness || readiness.ok) return { id, label, kind: "key", text: `${label}: ready` };
  return {
    id,
    label,
    kind: "absent",
    text: readiness.warning ?? `${label}: not ready`,
    ...(login?.kind === "login" ? { login: login.harness } : {}),
  };
}
