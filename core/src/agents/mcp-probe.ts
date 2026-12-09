import { spawn } from "node:child_process";
import type { McpServer } from "@agentclientprotocol/sdk";

/**
 * Ask one server for its tools. A short timeout, then the process is killed.
 * Failure text is scrubbed of any secret that was sent with the request.
 */

const PROTOCOL = "2024-11-05";

export async function probeMcp(
  server: McpServer,
  options?: { timeoutMs?: number; secrets?: string[] },
): Promise<{ ok: boolean; tools: string[]; message: string }> {
  const timeoutMs = options?.timeoutMs ?? 4000;
  const secrets = (options?.secrets ?? []).filter(Boolean);
  try {
    // Stdio has no type. HTTP and SSE share a POST probe. ACP rides the agent channel, so it is not probed here.
    let tools: string[];
    if ("type" in server && (server.type === "http" || server.type === "sse")) {
      tools = await probeHttp(server, timeoutMs);
    } else if ("type" in server) {
      throw new Error("This transport is not tested from Lilac");
    } else {
      tools = await probeStdio(server, timeoutMs);
    }
    const names = tools.filter((name) => name && !secrets.some((secret) => name.includes(secret)));
    return { ok: true, tools: names, message: names.length === 1 ? "1 tool" : `${names.length} tools` };
  } catch (error) {
    return {
      ok: false,
      tools: [],
      message: scrub(error instanceof Error ? error.message : "connection failed", secrets),
    };
  }
}

function scrub(text: string, secrets: string[]) {
  let next = text;
  for (const secret of secrets) next = next.split(secret).join("***");
  return next.replace(/\s+/g, " ").trim().slice(0, 180) || "connection failed";
}

function frame(message: unknown) {
  const body = JSON.stringify(message);
  return `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
}

const initialize = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "lilac", version: "0" } },
};
const listed = { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} };

function toolNames(message: unknown): string[] | undefined {
  const obj = message && typeof message === "object" ? (message as Record<string, unknown>) : undefined;
  const result = obj?.result;
  if (!result || typeof result !== "object") return undefined;
  const tools = (result as { tools?: unknown }).tools;
  if (!Array.isArray(tools)) return undefined;
  return tools.map((tool) => {
    const name = tool && typeof tool === "object" ? (tool as { name?: unknown }).name : undefined;
    return typeof name === "string" ? name : "";
  });
}

/** MCP stdio framing, and a bare JSON line for a server that does not frame. */
function takeMessages(buffer: string): { messages: unknown[]; rest: string } {
  const messages: unknown[] = [];
  let rest = buffer;
  for (;;) {
    const headerEnd = rest.indexOf("\r\n\r\n");
    const lineEnd = rest.indexOf("\n");
    if (headerEnd >= 0 && (lineEnd < 0 || headerEnd < lineEnd)) {
      const headers = rest.slice(0, headerEnd);
      const length = /content-length:\s*(\d+)/i.exec(headers);
      if (!length) break;
      const size = Number(length[1]);
      const start = headerEnd + 4;
      if (rest.length < start + size) break;
      messages.push(JSON.parse(rest.slice(start, start + size)));
      rest = rest.slice(start + size);
      continue;
    }
    if (lineEnd < 0) break;
    const line = rest.slice(0, lineEnd).trim();
    rest = rest.slice(lineEnd + 1);
    if (!line.startsWith("{")) continue;
    messages.push(JSON.parse(line));
  }
  return { messages, rest };
}

function probeStdio(server: Extract<McpServer, { command: string }>, timeoutMs: number) {
  return new Promise<string[]>((resolve, reject) => {
    const child = spawn(server.command, server.args, {
      env: { ...process.env, ...Object.fromEntries(server.env.map((item) => [item.name, item.value])) },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let buffer = "";
    let settled = false;
    const finish = (error?: Error, tools?: string[]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill("SIGKILL");
      if (error) reject(error);
      else resolve(tools ?? []);
    };
    const timer = setTimeout(() => finish(new Error("Timed out")), timeoutMs);
    child.on("error", (error) => finish(error));
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      try {
        const taken = takeMessages(buffer);
        buffer = taken.rest;
        for (const message of taken.messages) {
          const names = toolNames(message);
          if (names) finish(undefined, names);
        }
      } catch {
        finish(new Error("The server reply was not valid"));
      }
    });
    child.stdin.write(frame(initialize));
    child.stdin.write(frame(listed));
  });
}

async function probeHttp(server: Extract<McpServer, { type: "http" | "sse" }>, timeoutMs: number) {
  const headers = Object.fromEntries(server.headers.map((item) => [item.name, item.value]));
  const response = await fetch(server.url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      ...headers,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    body: JSON.stringify(initialize),
  });
  if (response.status === 401 || response.status === 403) throw new Error("Needs sign-in");
  if (!response.ok) throw new Error(`The server returned ${response.status}`);
  const session = response.headers.get("mcp-session-id");
  const first = await readHttpBody(response);
  const early = first.map(toolNames).find((names) => names);
  if (early) return early;
  const follow = await fetch(server.url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      ...headers,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      ...(session ? { "mcp-session-id": session } : {}),
    },
    body: JSON.stringify(listed),
  });
  if (follow.status === 401 || follow.status === 403) throw new Error("Needs sign-in");
  if (!follow.ok) throw new Error(`The server returned ${follow.status}`);
  const second = await readHttpBody(follow);
  const names = second.map(toolNames).find((item) => item);
  if (!names) throw new Error("The server did not list tools");
  return names;
}

async function readHttpBody(response: Response): Promise<unknown[]> {
  const type = response.headers.get("content-type") ?? "";
  const text = await response.text();
  if (type.includes("text/event-stream")) {
    return text
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => JSON.parse(line.slice(5).trim()));
  }
  return [JSON.parse(text)];
}
