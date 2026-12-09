import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Http } from "../literature/http.js";
import { runGraphCommand } from "./command.js";
import { startFakeGraphs } from "./fake-graphs.test-helper.js";

export const TOKEN = "token-test";

/** Every fetch fails, so `add` in these tests never reaches the network. */
const offline = new Http(async () => {
  throw new Error("offline");
}, {});

/** A fake server, a signed-in config dir, and a way to make projects that share them. */
export async function world() {
  const server = await startFakeGraphs();
  const root = await mkdtemp(path.join(tmpdir(), "lilac-sync-"));
  const tokenFile = path.join(root, "token");
  await writeFile(tokenFile, `${TOKEN}\n`);
  const env = {
    LILAC_CONFIG_DIR: path.join(root, "config"),
    LILAC_SERVER: server.origin,
    LILAC_TOKEN_FILE: tokenFile,
  };

  const outputs: string[] = [];
  /** A project folder. `run` is `lilac graph ...` there. */
  async function project(name: string, projectEnv: NodeJS.ProcessEnv = env) {
    const dir = path.join(root, name);
    await mkdir(dir, { recursive: true });
    return {
      dir,
      graph: (graph = "reading") => path.join(dir, ".lilac", "graphs", graph),
      async run(...argv: string[]) {
        const result = await runGraphCommand(
          argv,
          dir,
          { http: offline, gate: () => true, project: dir },
          projectEnv,
        );
        outputs.push(result.output);
        return result;
      },
    };
  }
  return {
    server,
    env,
    outputs,
    project,
    close: async () => {
      await server.close();
      await rm(root, { recursive: true });
    },
  };
}

export const read = (file: string) => readFile(file, "utf8");
