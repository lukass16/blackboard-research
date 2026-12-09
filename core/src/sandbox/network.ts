/** Network policy: which hosts a sandboxed process may reach without asking. */

export type NetworkMode =
  // No sandbox: agents and runs reach anything, as before.
  | "off"
  // Every host asks first.
  | "ask"
  // Listed hosts pass; every other host asks.
  | "allowlist";

/** `[network]` in `lilac.toml`. `allow` adds hosts to the defaults below. */
export type NetworkConfig = { mode?: NetworkMode; allow?: string[] };

/**
 * Hosts for reading the literature. This is the seam for new sources: a literature backend adds
 * its hosts here and the sandbox picks them up. `host:port` limits an entry to that port.
 */
export const LITERATURE_HOSTS = [
  "arxiv.org",
  "export.arxiv.org",
  "api.openalex.org",
  "api.semanticscholar.org",
  "doi.org",
  // Zotero's local API. A sandboxed tool reaches loopback only through the proxy (NO_PROXY skips it),
  // so the core's own client is the usual reader; the entry keeps the policy honest.
  "localhost:23119",
  "127.0.0.1:23119",
];

/** Where `uv` and `pip` download from. */
export const PACKAGE_HOSTS = ["pypi.org", "files.pythonhosted.org"];

/** The model gateway and its catalog and usage APIs. Model calls come from the agent process, not its shell. */
export const MODEL_HOSTS = ["openrouter.ai"];

export type NetworkPolicy = { mode: NetworkMode; allow: string[] };

/** The effective policy: defaults plus the project's own hosts. `ask` starts from an empty list. */
export function networkPolicy(config: NetworkConfig = {}): NetworkPolicy {
  const mode = config.mode ?? "allowlist";
  if (!["off", "ask", "allowlist"].includes(mode)) throw new Error(`Unknown [network] mode: ${mode}`);
  const defaults = mode === "allowlist" ? [...LITERATURE_HOSTS, ...PACKAGE_HOSTS, ...MODEL_HOSTS] : [];
  return { mode, allow: [...new Set([...defaults, ...(config.allow ?? [])])] };
}

/**
 * The core's own page fetches (linked sources) follow the sandbox's rules: `off` passes everything, a
 * listed host passes, and any other host asks. An approval is remembered until the core restarts; a
 * refusal is not, so the next try asks again.
 */
export function networkGate(policy: NetworkPolicy, ask: (host: string, port?: number) => Promise<boolean>) {
  const approved = new Set<string>();
  return async (host: string) => {
    const [name = host, port] = host.split(":");
    const listed = policy.allow.some(
      (entry) =>
        entry === host || entry === name || (entry.startsWith("*.") && name.endsWith(entry.slice(1))),
    );
    if (policy.mode === "off" || listed || approved.has(host)) return true;
    const allowed = await ask(name, port ? Number(port) : undefined);
    if (allowed) approved.add(host);
    return allowed;
  };
}
