import { DEFAULT_SERVER } from "../../remote/account.js";
import type { ControlPlane } from "../../remote/api.js";

/**
 * What a person pastes to an outside agent so it can reach one graph: where it is, how to sign in, and the
 * command that prints everything else. Without a `token` the block holds a stand-in, so it can be shown,
 * copied and logged freely; with one it is a secret and must not be logged.
 */
export function agentBlock(graph: string, server: string, token?: string): string {
  return [
    `Use my Lilac knowledge graph "${graph}". Run \`npx -y lilac-graph guide\` first and follow it.`,
    "",
    token
      ? `export LILAC_API_TOKEN=${token}`
      : "export LILAC_API_TOKEN=lilac_at_...   # paste the token from Settings on the site",
    `export LILAC_GRAPH=${graph}`,
    ...(server === DEFAULT_SERVER ? [] : [`export LILAC_SERVER=${server}`]),
  ].join("\n");
}

/** Make a token that reaches only this graph, and the block to paste with it. The token is shown once. */
export async function giveToAgent(api: Pick<ControlPlane, "createApiToken">, graph: string, server: string) {
  const { token } = await api.createApiToken({ name: `agent: ${graph}`, graphs: [graph] });
  return agentBlock(graph, server, token);
}
