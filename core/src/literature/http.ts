import { LITERATURE_HOSTS } from "../sandbox/network.js";

/** Minimum gap between two requests to one host, in ms. arXiv asks for one request per 3 seconds. */
const GAPS: Record<string, number> = { "export.arxiv.org": 3000, "api.openalex.org": 150 };

export type Fetch = (
  url: string,
  init?: { signal?: AbortSignal; headers?: Record<string, string>; redirect?: "manual" },
) => Promise<{
  ok: boolean;
  status: number;
  headers?: { get(name: string): string | null };
  text(): Promise<string>;
}>;

/** Decides, per `host[:port]`, whether a request may go out. A page fetch asks the user here. */
export type HostGate = (host: string) => Promise<boolean> | boolean;

const MAX_REDIRECTS = 5;

/** What an answer was: where it ended up, its content type, and its text (empty for a binary answer). */
export type HttpPage = { url: string; type: string; body: string };

/** One door to the network for every literature backend: host allowlist, per-host pacing, timeout. */
export class Http {
  // When each host may be called again.
  private readonly nextSlot = new Map<string, number>();

  constructor(
    private readonly send: Fetch = fetch,
    private readonly gaps: Record<string, number> = GAPS,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((done) => setTimeout(done, ms)),
  ) {}

  /** A literature API answer. Only literature hosts pass. */
  async text(url: string): Promise<string> {
    const gate: HostGate = (host) => {
      if (!LITERATURE_HOSTS.includes(host)) throw new Error(`${host} is not a literature host`);
      return true;
    };
    return (await this.get(url, gate)).body;
  }

  /** Any web page the user linked. `gate` answers for every host, including each redirect's. */
  get(url: string, gate: HostGate): Promise<HttpPage> {
    return this.request(url, gate, 0);
  }

  private async request(url: string, gate: HostGate, hops: number): Promise<HttpPage> {
    // `host` keeps a non-default port, matching `host:port` entries in the network list.
    const { host, protocol } = new URL(url);
    if (protocol !== "http:" && protocol !== "https:") throw new Error(`${url} is not a web address`);
    if (!(await gate(host))) throw new Error(`${host} is not allowed`);
    // Reserve the slot before waiting, so concurrent calls queue instead of bursting.
    const slot = Math.max(Date.now(), this.nextSlot.get(host) ?? 0);
    this.nextSlot.set(host, slot + (this.gaps[host] ?? 0));
    if (slot > Date.now()) await this.sleep(slot - Date.now());

    // Redirects are followed by hand, so a hop to another host meets the gate too.
    const response = await this.send(url, {
      signal: AbortSignal.timeout(15_000),
      headers: { "user-agent": "lilac (research notebook)" },
      redirect: "manual",
    });
    const location = response.headers?.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      if (hops >= MAX_REDIRECTS) throw new Error(`${host} redirected too many times`);
      return this.request(new URL(location, url).href, gate, hops + 1);
    }
    if (!response.ok) throw new Error(`${host} answered ${response.status}`);
    const type = response.headers?.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
    // A binary answer (a PDF) is not read; the caller sees its type and decides.
    const readable = !type || type.startsWith("text/") || /json|xml/.test(type);
    return { url, type, body: readable ? await response.text() : "" };
  }

  async json(url: string): Promise<unknown> {
    return JSON.parse(await this.text(url));
  }
}
