import { randomUUID } from "node:crypto";
import type { CoreCall, Tool } from "../research/mcp.js";
import { isLoginService, type LoginBegin, loginLabel, publicLoginError } from "./login-request.js";

/**
 * `request_login` on the lilac MCP server. The client's URL elicitation opens the system browser.
 * A one-time code is shown in that prompt for the person to type on the page. The tool result is
 * one short line. Tokens are not requested back, and a pasted secret in the response is ignored.
 */

const text = { type: "string" as const };

export const LOGIN_TOOLS: Tool[] = [
  {
    name: "request_login",
    description: [
      "Ask the person to sign in. `service` is gh, claude, codex, or oauth.",
      "For oauth, `url` is the https page to open. The client opens the system browser.",
      "A one-time code, when the CLI prints one, is shown for them to type on the page.",
      "Returns a short line when the login finishes. Never a token or a key.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        service: { ...text, description: "gh, claude, codex, or oauth" },
        url: { ...text, description: "https page. Required when service is oauth" },
      },
      required: ["service"],
    },
  },
];

/** What the MCP client said it can ask the person. An empty elicitation object is form-only. */
export function readElicitCaps(capabilities: unknown): { form: boolean; url: boolean } {
  if (!capabilities || typeof capabilities !== "object") return { form: false, url: false };
  const elicitation = (capabilities as { elicitation?: unknown }).elicitation;
  if (!elicitation || typeof elicitation !== "object") return { form: false, url: false };
  const modes = elicitation as Record<string, unknown>;
  const named = "form" in modes || "url" in modes;
  return { form: !named || "form" in modes, url: "url" in modes };
}

export type ElicitRequest = {
  mode: "url";
  elicitationId: string;
  url: string;
  message: string;
};

export type ElicitResult = { action?: string };

export type Elicitor = (request: ElicitRequest) => Promise<ElicitResult>;

export type LoginTurn = {
  elicit?: Elicitor;
  caps?: { url: boolean };
  complete?: (elicitationId: string) => void;
};

/** The tool result, or `undefined` when `name` is not `request_login`. */
export async function callLoginTool(
  name: string,
  args: Record<string, unknown>,
  call: CoreCall,
  agent: string | undefined,
  turn: LoginTurn | undefined,
): Promise<string | undefined> {
  if (name !== "request_login") return undefined;
  try {
    return await runLogin(args, call, agent, turn);
  } catch (error) {
    throw publicLoginError(error);
  }
}

async function runLogin(
  args: Record<string, unknown>,
  call: CoreCall,
  agent: string | undefined,
  turn: LoginTurn | undefined,
) {
  if (!agent) throw new Error("request_login is only for channel members.");
  const service = typeof args.service === "string" ? args.service.trim().toLowerCase() : "";
  if (service === "oauth") return openPage(args.url, turn);
  if (!isLoginService(service)) throw new Error("service is gh, claude, codex, or oauth.");
  const elicit = needBrowser(turn);
  const begun = (await call("logins/begin", { service })) as LoginBegin;
  if (begun.state === "signed-in") return `Signed in to ${loginLabel(service)}.`;
  const elicitationId = randomUUID();
  const request: ElicitRequest = {
    mode: "url",
    elicitationId,
    url: begun.url,
    message: promptMessage(loginLabel(service), begun.code),
  };
  // The client opens the page. This call stays open until the CLI status check passes.
  let answer: ElicitResult;
  try {
    answer = await elicit(request);
  } catch (error) {
    await cancelQuiet(call, begun.id);
    throw error;
  }
  // URL mode has no content. A secret pasted here would be the wrong channel, so it is ignored.
  if (answer.action !== "accept") {
    await cancelQuiet(call, begun.id);
    throw new Error(
      answer.action === "decline" ? "The person declined the login." : "The login was dismissed.",
    );
  }
  const done = (await call("logins/wait", { id: begun.id })) as { ok: boolean };
  if (!done.ok) throw new Error(`${loginLabel(service)} login did not finish.`);
  turn?.complete?.(elicitationId);
  return `Signed in to ${loginLabel(service)}.`;
}

/** A page the agent named. Opening it is the whole result: there is no credential to check. */
async function openPage(raw: unknown, turn: LoginTurn | undefined) {
  const elicit = needBrowser(turn);
  const url = httpsPage(raw);
  const elicitationId = randomUUID();
  const answer = await elicit({
    mode: "url",
    elicitationId,
    url,
    message: "Sign in. Open the page and approve the login.",
  });
  if (answer.action !== "accept") {
    throw new Error(
      answer.action === "decline" ? "The person declined the login." : "The login was dismissed.",
    );
  }
  return "The login page was opened in the browser. Lilac did not receive a token.";
}

function needBrowser(turn: LoginTurn | undefined): Elicitor {
  if (!turn?.elicit) throw new Error("Login is unavailable in this session.");
  if (!turn.caps?.url) throw new Error("This client cannot open a browser for a login.");
  return turn.elicit;
}

function httpsPage(raw: unknown): string {
  if (typeof raw !== "string") throw new Error("Need an https login page.");
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error("Need an https login page.");
  }
  if (url.protocol !== "https:") throw new Error("The login page must be https.");
  return url.toString();
}

function promptMessage(label: string, code?: string) {
  if (code) return `Sign in to ${label}. Your one-time code is ${code}. Open the page and enter the code.`;
  return `Sign in to ${label}. Open the page and approve the login.`;
}

async function cancelQuiet(call: CoreCall, id: string) {
  await call("logins/cancel", { id }).catch(() => {});
}
