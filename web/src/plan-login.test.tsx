import assert from "node:assert/strict";
import { test } from "node:test";
import type { LoginStatus } from "@lilac/core/protocol";
import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Core } from "./core";
import {
  agentAuthStatus,
  beginPlanLogin,
  LoginIndicator,
  loginsToOffer,
  PlanLoginPrompt,
  pollUntilPlanLogin,
  rosterPlanHarness,
} from "./plan-login";

const ABSENT: LoginStatus[] = [
  { harness: "claude", state: "absent", detail: "Not signed in" },
  { harness: "codex", state: "absent", detail: "Not signed in" },
];

test("an empty roster offers a login only for CLIs that are not on a plan", () => {
  assert.deepEqual(loginsToOffer([], ABSENT), ["claude", "codex"]);
  assert.deepEqual(
    loginsToOffer(
      [],
      [
        { harness: "claude", state: "plan", detail: "Subscription login" },
        { harness: "codex", state: "absent", detail: "Not signed in" },
      ],
    ),
    ["codex"],
  );
  assert.deepEqual(loginsToOffer([], undefined), []);
});

test("a roster offers login only for its own missing plan", () => {
  assert.deepEqual(loginsToOffer([{ harness: "codex" }, { harness: "opencode" }], ABSENT), ["codex"]);
  assert.deepEqual(
    loginsToOffer(
      [{ harness: "claude-code" }],
      [
        { harness: "claude", state: "plan", detail: "Subscription login" },
        { harness: "codex", state: "absent", detail: "Not signed in" },
      ],
    ),
    [],
  );
});

test("pollUntilPlanLogin re-probes until the CLI reports a plan", async () => {
  let calls = 0;
  const probe = async () => {
    calls += 1;
    const claude = calls >= 3 ? ("plan" as const) : ("absent" as const);
    return [
      { harness: "claude" as const, state: claude, detail: "" },
      { harness: "codex" as const, state: "absent" as const, detail: "" },
    ];
  };
  let waits = 0;
  const ok = await pollUntilPlanLogin(probe, "claude", {
    intervalMs: 1,
    maxAttempts: 10,
    wait: async () => {
      waits += 1;
    },
  });
  assert.equal(ok, true);
  assert.equal(calls, 3);
  assert.equal(waits, 2);
});

test("a plan login hides Log in and can show a short confirmation", () => {
  const html = renderToStaticMarkup(
    <PlanLoginPrompt
      harnesses={[]}
      confirmations={{ claude: "Logged in with your Claude plan" }}
      onLogin={() => {}}
      onRefresh={() => {}}
    />,
  );
  assert.match(html, /Logged in with your Claude plan/);
  assert.equal(html.includes("Log in to"), false);
});

test("Log in names the CLI, and Refresh is the other way to re-probe", () => {
  let logged: string | undefined;
  let refreshed = false;
  const html = renderToStaticMarkup(
    <PlanLoginPrompt
      harnesses={["claude"]}
      onLogin={(harness) => {
        logged = harness;
      }}
      onRefresh={() => {
        refreshed = true;
      }}
    />,
  );
  assert.match(html, /Log in to Claude Code/);
  assert.match(html, /Refresh/);
  assert.match(html, /This app never reads the token/);
  assert.equal(html.includes("Log in to Codex"), false);
  clickClass(
    <PlanLoginPrompt
      harnesses={["claude"]}
      onLogin={(harness) => {
        logged = harness;
      }}
      onRefresh={() => {
        refreshed = true;
      }}
    />,
    "plan-login-start",
  );
  assert.equal(logged, "claude");
  assert.equal(refreshed, false);
});

test("agentAuthStatus names plan, key, and missing logins for tooltips", () => {
  const plan = [
    { harness: "claude" as const, state: "plan" as const, detail: "Subscription login" },
    { harness: "codex" as const, state: "absent" as const, detail: "Not signed in" },
  ];
  assert.equal(agentAuthStatus("claude", plan, []).text, "Claude Code: logged in with your Claude plan");
  assert.equal(agentAuthStatus("claude", plan, []).kind, "plan");
  assert.equal(
    agentAuthStatus("codex", plan, [{ provider: "openai", envVar: "OPENAI_API_KEY", source: "file" }]).kind,
    "key",
  );
  assert.match(
    agentAuthStatus("codex", plan, [{ provider: "openai", envVar: "OPENAI_API_KEY", source: "file" }]).text,
    /OpenAI API key/,
  );
  assert.equal(agentAuthStatus("codex", plan, []).text, "Codex: not logged in");
  assert.equal(rosterPlanHarness("claude-code"), "claude");
  assert.equal(rosterPlanHarness("opencode"), null);
});

test("LoginIndicator is a button only when login is missing", () => {
  const plan = renderToStaticMarkup(
    <LoginIndicator auth={{ kind: "plan", text: "Claude Code: logged in with your Claude plan" }} />,
  );
  assert.match(plan, /✓/);
  assert.equal(plan.includes("<button"), false);
  const absent = renderToStaticMarkup(
    <LoginIndicator auth={{ kind: "absent", text: "Codex: not logged in" }} onLogin={() => {}} />,
  );
  assert.match(absent, /<button/);
  assert.match(absent, /Codex: not logged in/);
});

test("beginPlanLogin opens the terminal on the id the core returns", async () => {
  const calls: Array<[string, unknown]> = [];
  let adopted = "";
  let opened = false;
  const core = {
    call: async (method: string, params?: unknown) => {
      calls.push([method, params]);
      return { id: "term-9" };
    },
    on: () => () => {},
  } as Core;
  await beginPlanLogin(
    core,
    "codex",
    (id) => {
      adopted = id;
    },
    () => {
      opened = true;
    },
  );
  assert.deepEqual(calls, [["logins/start", { harness: "codex" }]]);
  assert.equal(adopted, "term-9");
  assert.equal(opened, true);
});

function clickClass(node: ReactNode, className: string) {
  if (Array.isArray(node)) {
    for (const child of node) clickClass(child, className);
    return;
  }
  if (!isValidElement(node)) return;
  const props = node.props as { className?: string; onClick?: () => void; children?: ReactNode };
  if (props.className?.split(" ").includes(className)) props.onClick?.();
  const type = node.type;
  const rendered =
    typeof type === "function" ? (type as (next: typeof props) => ReactNode)(props) : props.children;
  clickClass(rendered, className);
}
