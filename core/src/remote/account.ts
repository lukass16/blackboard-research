import { chmod, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * This machine's Lilac account: which server it talks to, and the credential `lilac login` got from it.
 * Both live in `account.json` in the app config dir, readable by its owner only, like `keys.json`.
 * The desktop shell imports this file too, so it uses Node built-ins only and takes the folder as an argument.
 */

/** Lilac's control plane. A lab that runs its own server sets another address (`lilac server <url>`). */
export const DEFAULT_SERVER = "https://api.lilac-research.com";

/** What `lilac login` stores. `token` is a secret: never print it or put it on a command line. */
export type Credential = { token: string; machineId?: string; name?: string };

/** `account.json`. Credentials are kept per server, so switching servers does not lose a login. */
export type Account = { server?: string; credentials?: Record<string, Credential> };

/**
 * A server address in canonical form: `https://host[:port]`, no path. Plain `http` only for loopback,
 * where a fake relay or a server under development runs; anything else would send the token in clear.
 */
export function normalizeServer(raw: string): string {
  const bare = /^[a-z]+:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`;
  let url: URL;
  try {
    url = new URL(bare);
  } catch {
    throw new Error(`Not a server address: ${raw}`);
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback))
    throw new Error(`The server must use https: ${raw}`);
  return url.origin;
}

/** The server in use: a `--server` flag, then `LILAC_SERVER`, then the saved setting, then Lilac's own. */
export function resolveServer(account: Account, env: NodeJS.ProcessEnv = process.env, flag?: string): string {
  return normalizeServer(flag || env.LILAC_SERVER || account.server || DEFAULT_SERVER);
}

export async function readAccount(dir: string): Promise<Account> {
  const file = path.join(dir, "account.json");
  const info = await stat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (!info) return {};
  // Like ssh: a credential file other users can read is refused until it is fixed.
  if (process.platform !== "win32" && info.mode & 0o077)
    throw new Error(`${file} is readable by other users. Run: chmod 600 ${file}`);
  return JSON.parse(await readFile(file, "utf8"));
}

/** Read, change, write back. Written beside the file and renamed, so a crash never leaves half a file. */
export async function updateAccount(dir: string, change: (account: Account) => Account) {
  const next = change(await readAccount(dir));
  const file = path.join(dir, "account.json");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  await chmod(temp, 0o600);
  await rename(temp, file);
  return next;
}

/** Save the server setting. `undefined` goes back to Lilac's own server. */
export function saveServer(dir: string, raw: string | undefined) {
  const server = raw ? normalizeServer(raw) : undefined;
  return updateAccount(dir, (account) => ({ ...account, server }));
}

/**
 * The credential for `server`. `LILAC_TOKEN_FILE` wins: containers and Lilac cloud machines get a token
 * file instead of running `lilac login`.
 */
export async function readCredential(
  dir: string,
  server: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Credential | undefined> {
  if (env.LILAC_TOKEN_FILE) {
    const token = (await readFile(env.LILAC_TOKEN_FILE, "utf8")).trim();
    return token ? { token } : undefined;
  }
  return (await readAccount(dir)).credentials?.[server];
}

/** Store or (with `undefined`) drop the credential for `server`. */
export function saveCredential(dir: string, server: string, credential: Credential | undefined) {
  return updateAccount(dir, (account) => {
    const credentials = { ...account.credentials };
    if (credential) credentials[server] = credential;
    else delete credentials[server];
    return { ...account, credentials };
  });
}
