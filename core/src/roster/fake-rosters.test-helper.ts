import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import type { RosterSnapshot } from "../protocol.js";
import type { RosterRef, RosterSave, RosterSummary, RosterVersion } from "../remote/wire.js";

/**
 * A fake of the platform's roster routes (wire contract section 10) for tests: the five `/v1/rosters`
 * routes, in memory, on a loopback port, with the contract's checks. The token is `token-<user>`, and each
 * user sees only their own rosters.
 */

type Version = { version: number; snapshot: RosterSnapshot; note: string; createdAt: string };
type Stored = { version: number; forkOf?: RosterRef; versions: Version[] };

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const KEPT = 10;
const MAX_BODY = 2 * 1024 * 1024;
const MAX_SNAPSHOT = 512 * 1024;

/** The contract's snapshot checks; a message for the first that fails. */
function snapshotProblem(snapshot: RosterSnapshot): string | undefined {
  const agents = snapshot?.agents;
  if (!Array.isArray(agents) || agents.length < 1 || agents.length > 24)
    return "snapshot.agents must hold 1 to 24 agents";
  const names = new Set<string>();
  for (const agent of agents) {
    const { member, profile } = agent ?? {};
    if (typeof member?.name !== "string" || !member.name) return "member.name must be a non-empty string";
    if (names.has(member.name)) return `member.name "${member.name}" is duplicated`;
    names.add(member.name);
    if (member.color !== undefined && typeof member.color !== "string")
      return "member.color must be a string";
    if (member.coordinator !== undefined && typeof member.coordinator !== "boolean")
      return "member.coordinator must be a boolean";
    if (typeof profile !== "string") return "profile must be a string";
  }
  if (JSON.stringify(snapshot).length > MAX_SNAPSHOT) return "snapshot is over 512 KB";
}

export type FakeRosters = Awaited<ReturnType<typeof startFakeRosters>>;

export async function startFakeRosters() {
  const rosters = new Map<string, Stored>(); // keyed "<user>/<name>"
  const requests: { method: string; url: string }[] = [];
  let tick = 0;

  const server = createServer(async (req: IncomingMessage, res) => {
    const send = (status: number, body?: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    const fail = (status: number, error: string, extra: object = {}) =>
      send(status, { error, message: error, ...extra });

    const url = new URL(req.url ?? "/", "http://fake");
    const user = req.headers.authorization?.match(/^Bearer token-(.+)$/)?.[1];
    if (!user) return fail(401, "unauthorized");
    requests.push({ method: req.method ?? "GET", url: `${url.pathname}${url.search}` });

    const route = /^\/v1\/rosters(?:\/([^/]+)(\/versions)?)?$/.exec(url.pathname);
    if (!route) return fail(404, "not_found");
    const name = route[1] && decodeURIComponent(route[1]);
    const stored = name ? rosters.get(`${user}/${name}`) : undefined;
    const newest = stored?.versions.at(-1);

    if (!name) {
      if (req.method !== "GET") return fail(404, "not_found");
      const summaries: RosterSummary[] = [...rosters]
        .filter(([key]) => key.startsWith(`${user}/`))
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([key, roster]) => ({
          name: key.slice(user.length + 1),
          version: roster.version,
          ...(roster.forkOf ? { forkOf: roster.forkOf } : {}),
          updatedAt: roster.versions.at(-1)?.createdAt ?? "",
          agents: (roster.versions.at(-1)?.snapshot.agents ?? []).map(({ member }) => ({
            name: member.name,
            color: member.color ?? null,
            coordinator: member.coordinator === true,
          })),
        }));
      return send(200, summaries);
    }

    if (req.method === "GET" && route[2]) {
      if (!stored) return fail(404, "not_found");
      const versions: RosterVersion[] = [...stored.versions]
        .reverse()
        .map(({ version, createdAt, note }) => ({ version, createdAt, note }));
      return send(200, versions);
    }
    if (req.method === "GET") {
      if (!stored || !newest) return fail(404, "not_found");
      const wanted = url.searchParams.get("version");
      if (wanted !== null && !/^[1-9][0-9]*$/.test(wanted)) return fail(400, "bad_request");
      const found =
        wanted === null ? newest : stored.versions.find((item) => item.version === Number(wanted));
      if (!found) return fail(404, "not_found");
      return send(200, {
        name,
        version: found.version,
        snapshot: found.snapshot,
        ...(stored.forkOf ? { forkOf: stored.forkOf } : {}),
        updatedAt: found.createdAt,
      });
    }
    if (req.method === "DELETE") {
      if (!stored) return fail(404, "not_found");
      rosters.delete(`${user}/${name}`);
      return send(204);
    }
    if (req.method === "PUT") {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size <= MAX_BODY) chunks.push(chunk);
      }
      if (size > MAX_BODY) return fail(413, "payload_too_large");
      if (!NAME.test(name)) return fail(400, "bad_request");
      const body = JSON.parse(Buffer.concat(chunks).toString()) as RosterSave;
      if (!Number.isInteger(body.baseVersion) || body.baseVersion < 0)
        return fail(400, "bad_request", { message: "baseVersion must be a non-negative integer" });
      const problem = snapshotProblem(body.snapshot);
      if (problem) return fail(400, "bad_request", { message: problem });
      const current = stored?.version ?? 0;
      if (body.baseVersion !== current)
        return fail(409, "stale", { message: `The roster is at version ${current}`, version: current });
      const roster = stored ?? { version: 0, versions: [] };
      roster.version += 1;
      roster.versions.push({
        version: roster.version,
        snapshot: body.snapshot,
        note: body.note ?? "",
        createdAt: new Date(Date.UTC(2026, 10, 29, 12, 0, ++tick)).toISOString(),
      });
      roster.versions = roster.versions.slice(-KEPT);
      if (body.forkOf) roster.forkOf = body.forkOf;
      rosters.set(`${user}/${name}`, roster);
      return send(200, { version: roster.version });
    }
    return fail(404, "not_found");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    origin,
    requests,
    /** Another writer's accepted save, as the same user or another one. Answers the new version. */
    seed(name: string, snapshot: RosterSnapshot, user = "test", note = "") {
      const roster = rosters.get(`${user}/${name}`) ?? { version: 0, versions: [] };
      roster.version += 1;
      roster.versions.push({
        version: roster.version,
        snapshot,
        note,
        createdAt: new Date(Date.UTC(2026, 10, 29, 12, 0, ++tick)).toISOString(),
      });
      roster.versions = roster.versions.slice(-KEPT);
      rosters.set(`${user}/${name}`, roster);
      return roster.version;
    },
    /** A roster as stored, for assertions. */
    roster: (name: string, user = "test") => rosters.get(`${user}/${name}`),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
