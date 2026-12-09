import { tmpdir } from "node:os";
import path from "node:path";
import { nodeFetch } from "../../remote/net.js";
import { runServiceCommand } from "./commands.js";
import { type FakeGraphService, startFakeGraphService } from "./fake-service.test-helper.js";

const noConfig = path.join(tmpdir(), "lilac-no-config");

/** A fake platform, a token for it, and `run`: `lilac-graph ...` from a folder, as an agent would type it. */
export async function serviceWorld() {
  const server = await startFakeGraphService();
  const token = server.issue("test");
  const envFor = (apiToken: string | undefined, graph?: string): NodeJS.ProcessEnv => ({
    LILAC_SERVER: server.origin,
    LILAC_CONFIG_DIR: noConfig, // never the real ~/.config/lilac
    ...(apiToken ? { LILAC_API_TOKEN: apiToken } : {}),
    ...(graph ? { LILAC_GRAPH: graph } : {}),
  });
  /** Run one command, with the world's token unless `env` replaces it. */
  const run = (cwd: string, argv: string[], env: NodeJS.ProcessEnv = envFor(token, "notes")) =>
    runServiceCommand(argv, { env, fetch: nodeFetch, prog: "lilac-graph", cwd });
  return { server, token, run, envFor, close: (): Promise<void> => (server as FakeGraphService).close() };
}
