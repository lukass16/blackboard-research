import http from "node:http";
import https from "node:https";
import { HttpsProxyAgent } from "https-proxy-agent";
import type { Fetch } from "./api.js";

/**
 * Node-side networking for the control plane, through a proxy when one is set. Clusters often allow
 * outbound traffic only through `HTTPS_PROXY`; `NO_PROXY` lists hosts to reach directly.
 */

/** The proxy for `url` from the environment, or `undefined` for a direct connection. */
export function proxyFor(url: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const target = new URL(url);
  const secure = target.protocol === "https:" || target.protocol === "wss:";
  const proxy = secure
    ? env.HTTPS_PROXY || env.https_proxy
    : env.HTTP_PROXY || env.http_proxy || env.HTTPS_PROXY || env.https_proxy;
  if (!proxy) return undefined;
  const skip = (env.NO_PROXY || env.no_proxy || "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase().replace(/:\d+$/, ""))
    .filter(Boolean);
  const host = target.hostname.toLowerCase();
  // `*` skips all; `.example.edu` and `example.edu` both cover the domain and its subdomains.
  const direct = skip.some((entry) => {
    if (entry === "*") return true;
    const domain = entry.replace(/^\*?\./, "");
    return host === domain || host.endsWith(`.${domain}`);
  });
  return direct ? undefined : proxy;
}

/** The agent for `url`: a CONNECT tunnel through the proxy, or `undefined`. Works for `ws` too. */
export function agentFor(url: string, env: NodeJS.ProcessEnv = process.env) {
  const proxy = proxyFor(url, env);
  return proxy ? new HttpsProxyAgent(proxy) : undefined;
}

/** A minimal `fetch` over Node's http(s), so it can take the proxy agent. Enough for JSON calls and whole files. */
export const nodeFetch: Fetch = (url, init) =>
  new Promise((resolve, reject) => {
    const target = new URL(url);
    const request = (target.protocol === "https:" ? https : http).request(
      target,
      { method: init.method, headers: init.headers, agent: agentFor(url), timeout: 30_000 },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          const body = Buffer.concat(chunks);
          resolve({
            status: response.statusCode ?? 0,
            text: async () => body.toString("utf8"),
            arrayBuffer: async () =>
              body.buffer.slice(body.byteOffset, body.byteOffset + body.length) as ArrayBuffer,
          });
        });
        response.on("error", reject);
      },
    );
    request.on("timeout", () => request.destroy(new Error(`No answer from ${target.origin}`)));
    request.on("error", reject);
    request.end(init.body);
  });
