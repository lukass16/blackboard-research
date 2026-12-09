import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

/**
 * Where `lilac-graph login` keeps its key, so later commands need no environment variables:
 * `graph-token.json` (keys per server) and, while a login waits for approval, `graph-login.json`.
 * Both are in `~/.config/lilac` (or `$XDG_CONFIG_HOME/lilac`, or `$LILAC_CONFIG_DIR`), readable by the owner only.
 */
export const configDir = (env: NodeJS.ProcessEnv) =>
  env.LILAC_CONFIG_DIR || path.join(env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "lilac");

/** A saved key: a secret, never printed. `name` is what the person approved (the agent's name). */
export type SavedToken = { token: string; name: string };

/** A login the person has not approved yet. `deviceCode` is a secret; the link and code are not. */
export type PendingLogin = {
  server: string;
  deviceCode: string;
  userCode: string;
  url: string;
  expiresAt: number;
  interval: number;
};

async function readJson<T>(file: string): Promise<T | undefined> {
  const info = await stat(file).catch(() => undefined);
  if (!info) return undefined;
  // Like ssh: a key file other users can read is refused until it is fixed.
  if (process.platform !== "win32" && info.mode & 0o077)
    throw new Error(`${file} is readable by other users. Run: chmod 600 ${file}`);
  return JSON.parse(await readFile(file, "utf8")) as T;
}

/** Written beside the file and renamed, so a crash never leaves half a file. */
async function writeJson(file: string, value: unknown) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await chmod(temp, 0o600);
  await rename(temp, file);
}

const tokenFile = (dir: string) => path.join(dir, "graph-token.json");
const pendingFile = (dir: string) => path.join(dir, "graph-login.json");

export const readSavedToken = async (dir: string, server: string) =>
  (await readJson<Record<string, SavedToken>>(tokenFile(dir)))?.[server];

export async function saveToken(dir: string, server: string, saved: SavedToken) {
  const all = (await readJson<Record<string, SavedToken>>(tokenFile(dir))) ?? {};
  await writeJson(tokenFile(dir), { ...all, [server]: saved });
  return tokenFile(dir);
}

export const readPending = (dir: string) => readJson<PendingLogin>(pendingFile(dir));
export const savePending = (dir: string, pending: PendingLogin) => writeJson(pendingFile(dir), pending);
export const dropPending = (dir: string) => rm(pendingFile(dir), { force: true });
