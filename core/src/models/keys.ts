import { chmod, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

/**
 * API keys. A key lives outside every project: in the environment of the core, or in a file in the
 * app config dir. `lilac.toml` and the project repo never hold one. The core hands a key to an agent
 * process through that process's environment, and nowhere else.
 */

/** Where one provider's key is read from. Add a Keychain or libsecret store here later. */
export type KeyStore = {
  /** Shown in the settings UI: "env", "file". Never the key itself. */
  source: string;
  get: (provider: string) => Promise<string | undefined>;
  /** Absent on a read-only store such as the environment. `null` removes the key. */
  set?: (provider: string, key: string | null) => Promise<void>;
};

/** The app config dir, the same one the desktop app keeps `projects.json` in. */
export function appConfigDir(env: NodeJS.ProcessEnv = process.env) {
  if (env.LILAC_CONFIG_DIR) return env.LILAC_CONFIG_DIR;
  if (process.platform === "darwin") return path.join(homedir(), "Library", "Application Support", "lilac");
  return path.join(env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "lilac");
}

/** An MCP token's storage name is the env var itself (`GITHUB_MCP_TOKEN`), not a provider id. */
export function isStoredSecretName(name: string) {
  return /^[A-Z][A-Z0-9_]{0,63}$/.test(name);
}

/** Keys exported before the core started: `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`. `envVar` maps a provider to its name. */
export function envKeys(envVar: (provider: string) => string | undefined, env = process.env): KeyStore {
  return {
    source: "env",
    get: async (provider) => {
      const name = envVar(provider);
      return (name && env[name]) || undefined;
    },
  };
}

/** `keys.json` in the config dir: `{"openrouter": "sk-or-...", "anthropic": "sk-ant-..."}`, readable by its owner only. */
export function fileKeys(file = path.join(appConfigDir(), "keys.json")): KeyStore {
  async function read(): Promise<Record<string, string>> {
    const info = await stat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (!info) return {};
    // Like ssh: a key file other users can read is refused until it is fixed.
    if (process.platform !== "win32" && info.mode & 0o077) {
      throw new Error(`${file} is readable by other users. Run: chmod 600 ${file}`);
    }
    return JSON.parse(await readFile(file, "utf8"));
  }
  return {
    source: "file",
    get: async (provider) => (await read())[provider] || undefined,
    set: async (provider, key) => {
      const keys = await read();
      if (key === null) delete keys[provider];
      else keys[provider] = key;
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      // Write beside the file, then rename, so a crash never leaves a half-written key file.
      const temp = `${file}.${process.pid}.tmp`;
      await writeFile(temp, `${JSON.stringify(keys, null, 2)}\n`, { mode: 0o600 });
      await chmod(temp, 0o600);
      await rename(temp, file);
    },
  };
}

/** An ordered list of stores: the first one holding a key wins, and writes go to the first writable one. */
export class Keys {
  constructor(private readonly stores: KeyStore[]) {}

  async find(provider: string): Promise<{ key: string; source: string } | undefined> {
    for (const store of this.stores) {
      const key = await store.get(provider);
      if (key) return { key, source: store.source };
    }
  }

  async set(provider: string, key: string | null) {
    const store = this.stores.find((candidate) => candidate.set);
    if (!store?.set) throw new Error("No writable key store");
    await store.set(provider, key);
  }
}
