import { createHash } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import type {
  LinkedRow,
  MapGroup,
  PassageHit,
  Review,
  RowDigest,
  RowEdit,
  ServiceRow,
  TableRead,
} from "../../remote/wire.js";

/**
 * A fake of the platform's graph service (lilac-platform P1-P3) for tests: the routes of
 * `internal/graph-service-contract.md`, in memory, on a loopback port, with the contract's checks. A token
 * is made with `issue`, and each user sees only their own graphs. Search is any-word ranking over passages
 * split at headings, which is all the agents' checks need; the real ranker is the platform's own.
 */

type Stored = {
  id: string;
  title: string;
  kind: string;
  list: string;
  tags: string[]; // the first is the row's group
  suggested_tags: string[];
  summary: string;
  digest: string; // the `## Digest` section text, as written
  note: string;
  links: string[];
  related: string[];
  text: string;
  review?: Review; // a person's verdict, absent until given
  human_note?: string;
  human_edited?: string[]; // AI fields a person rewrote; a token's write to one is a 409
  original?: { path: string; type: string; bytes: number; sha256: string };
  from: string; // who added it: a token places only the rows it added
  date: string;
};
type Graph = { about: string; groups: Map<string, string>; rows: Map<string, Stored>; rev: number };
type Token = { user: string; name: string; readOnly: boolean; graphs?: string[] };

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MAX_FILE = 50 * 1024 * 1024;
const SMALL_GRAPH_TOKENS = 150_000;
const TEXT_FILE = /\.(md|markdown|txt|text|csv|json|toml|ya?ml|py|ts|js|html?)$/i;
const STOP = new Set(["the", "and", "for", "are", "what", "how", "does", "was", "with", "that", "this"]);

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "row";
const tokensOf = (text: string) => Math.ceil(text.length / 4);

type Table = { name: string; columns: string[]; entries: { entry: string; cells: string[] }[] };

/** A digest's facts (`- name: value`) and tables (`### Name` plus a Markdown table), as the platform parses them. */
function parseDigest(text: string) {
  const facts: { name: string; value: string }[] = [];
  const tables: Table[] = [];
  for (const line of text.split("\n")) {
    const heading = /^###\s+(.*)$/.exec(line);
    const fact = /^- ([a-z-]+):\s*(.*)$/.exec(line);
    if (heading) tables.push({ name: heading[1].trim(), columns: [], entries: [] });
    else if (fact && !tables.length) facts.push({ name: fact[1], value: fact[2] });
    else if (line.startsWith("|") && tables.length) {
      const table = tables[tables.length - 1];
      const cells = line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim());
      if (/^[-: ]+$/.test(cells.join(""))) continue;
      if (!table.columns.length) table.columns = cells;
      else table.entries.push({ entry: `${slug(table.name)}/${slug(cells[0])}`, cells });
    }
  }
  const fact = (name: string) => facts.find((entry) => entry.name === name)?.value ?? "";
  return { facts, tables, kind: fact("kind"), gist: fact("gist") };
}

const inGroup = (row: Stored, path: string | null) =>
  !path || row.tags.some((tag) => tag === path || tag.startsWith(`${path}/`));

/** The map's digest coverage, kinds and tables, as the platform counts them. */
function mapDigests(rows: Stored[]) {
  const parsed = rows.map((row) => parseDigest(row.digest));
  const kinds = new Map<string, number>();
  const tables = new Map<string, { name: string; rows: number; entries: number; columns: string[] }>();
  for (const digest of parsed) {
    if (digest.kind) kinds.set(digest.kind, (kinds.get(digest.kind) ?? 0) + 1);
    for (const table of digest.tables) {
      const use = tables.get(slug(table.name)) ?? { name: table.name, rows: 0, entries: 0, columns: [] };
      use.rows += 1;
      use.entries += table.entries.length;
      use.columns.push(...table.columns.filter((column) => !use.columns.includes(column)));
      tables.set(slug(table.name), use);
    }
  }
  return {
    digests: {
      rows: rows.filter((row) => row.digest).length,
      missing: rows.filter((row) => !row.digest).length,
      stale: 0,
    },
    kinds: [...kinds].map(([kind, count]) => ({ kind, rows: count })),
    tables: [...tables.values()],
  };
}

/** Cards for `?group=`, `?kind=` or `?rows=1`; the fake has no token budget, so none are left out. */
function mapCards(rows: Stored[], query: URLSearchParams, page: (row: Stored) => string) {
  const kind = query.get("kind");
  const group = query.get("group");
  if (!kind && !group && !query.get("rows")) return {};
  const cards = rows
    .filter((row) => (!kind || parseDigest(row.digest).kind === kind) && inGroup(row, group))
    .map((row) => ({
      row: row.id,
      title: row.title,
      kind: parseDigest(row.digest).kind,
      group: row.tags[0] ?? "",
      gist: parseDigest(row.digest).gist || row.summary,
      date: row.date,
      review: row.review ?? "not_reviewed",
      url: page(row),
    }));
  return { cards, more: 0 };
}

const digestView = (row: Stored): RowDigest | null => {
  if (!row.digest) return null;
  const { kind, gist, facts, tables } = parseDigest(row.digest);
  return {
    kind,
    also: [],
    gist,
    facts: facts.filter(({ name }) => name !== "kind" && name !== "gist"),
    tables: tables.map((table) => ({
      name: table.name,
      columns: table.columns,
      entries: table.entries.length,
      tokens: tokensOf(table.entries.map(({ cells }) => cells.join(" ")).join("\n")),
    })),
    by: "test",
    at: "2026-01-01",
    stale: false,
    problems: [],
  };
};

/** The row's text cut at headings: a part per heading, the first one under the row's title. */
function partsOf(row: Stored): { part: number; heading: string; text: string }[] {
  const cut = [{ heading: row.title, text: "" }];
  for (const line of row.text.split("\n")) {
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading) cut.push({ heading: heading[1], text: "" });
    else cut[cut.length - 1].text += `${line}\n`;
  }
  return cut
    .filter((entry) => entry.text.trim() || entry.heading !== row.title)
    .map((entry, index) => ({ part: index + 1, heading: entry.heading, text: entry.text.trim() }));
}

/** The groups as a tree: a row counts in every prefix of its first tag. */
function groupTree(graph: Graph): MapGroup[] {
  const counts = new Map<string, number>();
  for (const row of graph.rows.values()) {
    const path = row.tags[0]?.split("/") ?? [];
    for (let depth = 1; depth <= path.length; depth++) {
      const prefix = path.slice(0, depth).join("/");
      counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
    }
  }
  const children = (parent: string): MapGroup[] =>
    [...counts]
      .filter(
        ([path]) =>
          (parent ? path.startsWith(`${parent}/`) : true) &&
          path.split("/").length === (parent ? parent.split("/").length + 1 : 1),
      )
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([path, count]) => ({ path, about: graph.groups.get(path) ?? "", count, groups: children(path) }));
  return children("");
}

export type FakeGraphService = Awaited<ReturnType<typeof startFakeGraphService>>;

export async function startFakeGraphService() {
  const graphs = new Map<string, Graph>(); // keyed "<user>/<name>"
  const tokens = new Map<string, Token>();
  const requests: { method: string; url: string }[] = [];
  // Agent logins by device code: what was asked, and the person's answer once they give one.
  const logins = new Map<
    string,
    { userCode: string; name: string; graphs: string[]; answer?: "approved" | "denied" | "used" }
  >();
  let origin = "";

  const server = createServer(async (req: IncomingMessage, res) => {
    const send = (status: number, body?: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    const fail = (status: number, error: string, message = error) => send(status, { error, message });

    const url = new URL(req.url ?? "/", "http://fake");
    if (url.pathname === "/v1/login/start" || url.pathname === "/v1/login/poll") {
      let text = "";
      for await (const chunk of req) text += chunk;
      const sent = JSON.parse(text || "{}");
      if (url.pathname === "/v1/login/start") {
        const deviceCode = `device_${logins.size}`;
        const userCode = `BCDF-GH${String(logins.size).padStart(2, "0")}`;
        logins.set(deviceCode, { userCode, name: sent.machineName, graphs: sent.graphs ?? [] });
        return send(200, {
          deviceCode,
          userCode,
          verificationUrl: `${origin}/device`,
          verificationUrlComplete: `${origin}/device?code=${userCode}`,
          expiresIn: 600,
          interval: 5,
        });
      }
      const login = logins.get(sent.deviceCode);
      if (!login) return fail(404, "not_found", "unknown login");
      if (!login.answer) return send(200, { status: "pending" });
      if (login.answer !== "approved")
        return send(200, { status: login.answer === "used" ? "expired" : "denied" });
      login.answer = "used";
      const token = `lilac_at_login_${tokens.size}`;
      tokens.set(token, { user: "test", name: login.name, readOnly: false });
      return send(200, { status: "approved", machineId: "tok_1", token, userId: "test" });
    }
    const bearer = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    const token = bearer ? tokens.get(bearer) : undefined;
    if (!token) return fail(401, "unauthorized", "unknown or revoked token");
    requests.push({ method: req.method ?? "GET", url: `${url.pathname}${url.search}` });
    if (req.method !== "GET" && token.readOnly)
      return fail(403, "read_only", "this token can only read; make a token that can write");

    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_FILE) return fail(413, "file_too_large", "a file is at most 50 MB");
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks);
    const json = () => (body.length ? JSON.parse(body.toString("utf8")) : {});

    const route =
      /^\/v1\/graphs(?:\/([^/]+)(?:\/(map|passages|entries|digests|rows|files|push|groups)(?:\/(.+))?)?)?$/.exec(
        url.pathname,
      );
    if (!route) return fail(404, "not_found");
    const [, rawName, section, rawId] = route;
    const name = rawName && decodeURIComponent(rawName);
    const id = rawId && decodeURIComponent(rawId);

    if (!name) {
      const mine = [...graphs]
        .filter(([key]) => key.startsWith(`${token.user}/`))
        .map(([key, graph]) => ({
          name: key.slice(token.user.length + 1),
          rev: graph.rev,
          rowCount: graph.rows.size,
          updatedAt: "2026-11-29T00:00:00Z",
          about: graph.about,
        }))
        .filter((graph) => !token.graphs || token.graphs.includes(graph.name));
      return send(200, mine);
    }
    // A token limited to other graphs sees a graph as missing, not forbidden.
    if (token.graphs && !token.graphs.includes(name)) return fail(404, "not_found", "no such graph");
    const key = `${token.user}/${name}`;

    if (section === "push") return fail(403, "forbidden", "a token edits through rows and files, not push");
    if (!section) {
      if (req.method !== "PUT") return fail(404, "not_found");
      if (!NAME.test(name)) return fail(400, "bad_request", "invalid graph name");
      const created = !graphs.has(key);
      const graph = graphs.get(key) ?? { about: "", groups: new Map(), rows: new Map(), rev: 0 };
      const about = json().about ?? graph.about;
      if (created || about !== graph.about) graph.rev += 1;
      graph.about = about;
      graphs.set(key, graph);
      return send(created ? 201 : 200, { created, rev: graph.rev });
    }

    const graph = graphs.get(key);
    if (!graph) return fail(404, "not_found", "no such graph");
    const page = (row: Stored) =>
      `${origin}/graphs/${encodeURIComponent(name)}/${encodeURIComponent(row.id)}`;
    const titleOf = (rowId: string) => ({ row: rowId, title: graph.rows.get(rowId)?.title ?? rowId });
    /** A new row's id: a slug of its title, numbered on a clash. */
    const freshId = (title: string) => {
      let next = slug(title);
      for (let n = 2; graph.rows.has(next); n++) next = `${slug(title)}-${n}`;
      return next;
    };
    const add = (row: Omit<Stored, "id" | "suggested_tags" | "note" | "from" | "date" | "list">) => {
      const stored: Stored = {
        id: freshId(row.title),
        suggested_tags: [],
        note: "",
        list: "items",
        from: token.name,
        date: "2026-11-29",
        ...row,
      };
      graph.rows.set(stored.id, stored);
      graph.rev += 1;
      return stored;
    };

    if (section === "groups" && id && req.method === "PUT") {
      const about = json().about;
      if (typeof about !== "string" || id.split("/").some((part) => !part || part === ".."))
        return fail(400, "bad_request", "bad group path or about");
      if (about) graph.groups.set(id, about);
      else graph.groups.delete(id);
      graph.rev += 1;
      return send(200, { rev: graph.rev });
    }

    if (section === "map" && req.method === "GET") {
      const rows = [...graph.rows.values()];
      const tokens = tokensOf(rows.map((row) => row.text + row.summary).join(""));
      return send(200, {
        name,
        about: graph.about,
        url: `${origin}/graphs/${encodeURIComponent(name)}`,
        rev: graph.rev,
        rows: rows.length,
        tokens,
        small: tokens < SMALL_GRAPH_TOKENS,
        groups: groupTree(graph),
        newest: [...rows]
          .reverse()
          .slice(0, 5)
          .map((row) => ({ row: row.id, title: row.title, date: row.date, url: page(row) })),
        ...mapDigests(rows),
        ...mapCards(rows, url.searchParams, page),
      });
    }

    // One digest table across rows, rows in id order.
    if (section === "entries" && req.method === "GET") {
      const wanted = url.searchParams.get("table") ?? "";
      if (!wanted) return fail(400, "bad_request", "table is required");
      const kind = url.searchParams.get("kind");
      const group = url.searchParams.get("group");
      const columns = url.searchParams.get("columns")?.split(",");
      const words = (url.searchParams.get("match") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      const found = [...graph.rows.values()]
        .filter((row) => (!kind || parseDigest(row.digest).kind === kind) && inGroup(row, group))
        .sort((a, b) => a.id.localeCompare(b.id))
        .flatMap((row) => {
          const table = parseDigest(row.digest).tables.find((each) => slug(each.name) === slug(wanted));
          return table ? [{ row, table }] : [];
        });
      const all = [...new Set(found.flatMap(({ table }) => table.columns))];
      const kept = all.filter((column, at) => !columns || at === 0 || columns.includes(column));
      const lines = found.flatMap(({ row, table }) =>
        table.entries
          .filter((line) => words.every((word) => line.cells.join(" ").toLowerCase().includes(word)))
          .map((line) => ({
            row: row.id,
            title: row.title,
            entry: line.entry,
            cells: kept.map((column) => line.cells[table.columns.indexOf(column)] ?? ""),
          })),
      );
      return send(200, {
        table: slug(wanted),
        columns: kept,
        entries: lines,
        more: 0,
        tokens: tokensOf(JSON.stringify(lines)),
      });
    }

    // The worklist: rows with no digest, or with one that has a table with no rows.
    if (section === "digests" && req.method === "GET") {
      const all = url.searchParams.get("state") === "all";
      const rows = [...graph.rows.values()].flatMap((row) => {
        const digest = parseDigest(row.digest);
        const state = !row.digest
          ? "missing"
          : digest.tables.some((table) => !table.entries.length)
            ? "problems"
            : "ok";
        return state === "ok" && !all
          ? []
          : [{ row: row.id, title: row.title, state, tokens: tokensOf(row.text), url: page(row) }];
      });
      return send(200, { rows });
    }

    if (section === "passages" && req.method === "GET") {
      const question = (url.searchParams.get("q") ?? "").trim();
      if (question.length < 2) return fail(400, "bad_request", "q needs at least 2 characters");
      const budget = Number(url.searchParams.get("budget") ?? 2000);
      const limit = Number(url.searchParams.get("limit") ?? 8);
      if (!(limit >= 1 && limit <= 25) || !(budget >= 200 && budget <= 20000))
        return fail(400, "bad_request", "limit is 1-25 and budget is 200-20000");
      const exact = url.searchParams.get("exact") === "1";
      const words =
        question
          .toLowerCase()
          .match(/[a-z0-9]{3,}/g)
          ?.filter((word) => !STOP.has(word)) ?? [];
      const scored: { hit: PassageHit; score: number }[] = [];
      for (const row of graph.rows.values()) {
        const digest = parseDigest(row.digest);
        for (const table of digest.tables)
          for (const { entry, cells } of table.entries) {
            const text = cells.join(" | ");
            const score = words.filter((word) => text.toLowerCase().includes(word)).length;
            if (score)
              scored.push({
                score: score + 0.5,
                hit: {
                  row: row.id,
                  title: row.title,
                  part: 1,
                  heading: table.name,
                  unit: "entry",
                  entry,
                  kind: digest.kind,
                  text: text.slice(0, 600),
                  why: "words",
                  review: row.review ?? "not_reviewed",
                  url: page(row),
                },
              });
          }
        for (const part of partsOf(row)) {
          const hay = `${row.title} ${part.heading} ${part.text}`.toLowerCase();
          const score = exact
            ? Number(hay.includes(question.toLowerCase()))
            : words.filter((word) => hay.includes(word)).length;
          if (score)
            scored.push({
              score,
              hit: {
                row: row.id,
                title: row.title,
                part: part.part,
                heading: part.heading,
                unit: "passage",
                entry: "",
                kind: "",
                text: part.text.slice(0, 300),
                why: "words",
                review: row.review ?? "not_reviewed",
                url: page(row),
              },
            });
        }
      }
      // The platform ranks rejected sources below every other hit.
      scored.sort(
        (a, b) =>
          Number(a.hit.review === "rejected") - Number(b.hit.review === "rejected") ||
          b.score - a.score ||
          a.hit.row.localeCompare(b.hit.row) ||
          a.hit.part - b.hit.part,
      );
      const [onlyTable, onlyKind, onlyGroup] = ["in", "kind", "group"].map((key) =>
        url.searchParams.get(key),
      );
      const filtered = Boolean(onlyTable || onlyKind || onlyGroup);
      const keeps = ({ hit }: { hit: PassageHit }) =>
        (!onlyTable || hit.entry.startsWith(`${slug(onlyTable)}/`)) &&
        (!onlyKind || hit.kind === onlyKind) &&
        inGroup(graph.rows.get(hit.row) as Stored, onlyGroup);
      // What the filter hides: the best hits (up to the limit) that it dropped.
      const elsewhere = scored.slice(0, limit).filter((entry) => !keeps(entry)).length;
      const hits: PassageHit[] = [];
      let spent = 0;
      for (const { hit } of scored.filter(keeps)) {
        spent += tokensOf(hit.text + hit.heading) + 30;
        if ((spent > budget || hits.length >= limit) && hits.length) break;
        hits.push(hit);
      }
      // One step along `related`, marked with the hit it came from.
      const linked: LinkedRow[] = [];
      for (const hit of hits.slice(0, 3))
        for (const other of graph.rows.get(hit.row)?.related ?? []) {
          const row = graph.rows.get(other);
          if (
            row &&
            !hits.some((entry) => entry.row === other) &&
            !linked.some((entry) => entry.row === other)
          )
            linked.push({ row: row.id, title: row.title, via: hit.row, relation: "related", url: page(row) });
        }
      return send(200, { semantic: false, tokens: spent, hits, linked, ...(filtered && { elsewhere }) });
    }

    if (section === "files" && req.method === "GET")
      return send(200, {
        files: [...graph.rows.values()].flatMap((row) =>
          row.original
            ? [
                {
                  path: row.original.path,
                  row: row.id,
                  sha256: row.original.sha256,
                  bytes: row.original.bytes,
                },
              ]
            : [],
        ),
      });

    if (section === "files" && req.method === "PUT") {
      const filePath = url.searchParams.get("path") ?? "";
      if (
        !filePath ||
        filePath.length > 300 ||
        filePath.startsWith("/") ||
        filePath.split("/").includes("..")
      )
        return fail(400, "bad_request", "path must be relative, without ..");
      if (!body.length) return fail(400, "bad_request", "empty file");
      const sha256 = createHash("sha256").update(body).digest("hex");
      const bytes = body.length;
      const known = [...graph.rows.values()].find((row) => row.links.includes(`file:${filePath}`));
      const ifMatch = req.headers["if-match"]?.toString().replace(/^"|"$/g, "");
      if (ifMatch && known?.original?.sha256 !== ifMatch)
        return fail(412, "changed", "the file changed since you read it; read it again");
      if (known?.original?.sha256 === sha256)
        return send(200, { id: known.id, created: false, changed: false, sha256, bytes, rev: graph.rev });
      const type = req.headers["content-type"] ?? "application/octet-stream";
      const text = TEXT_FILE.test(filePath) ? body.toString("utf8") : "";
      const original = { path: filePath, type, bytes, sha256 };
      if (known) {
        Object.assign(known, { text, original });
        graph.rev += 1;
        return send(200, { id: known.id, created: false, changed: true, sha256, bytes, rev: graph.rev });
      }
      const title =
        url.searchParams.get("title") ||
        /^#\s+(.*)$/m.exec(text)?.[1] ||
        (filePath.split("/").pop() ?? filePath).replace(/\.[^.]+$/, "");
      const group = url.searchParams.get("group");
      const row = add({
        title,
        kind: "doc",
        tags: group ? [group] : [],
        summary: "",
        digest: "",
        links: [`file:${filePath}`],
        related: [],
        text,
        original,
      });
      return send(201, { id: row.id, created: true, changed: true, sha256, bytes, rev: graph.rev });
    }

    if (section === "rows" && !id && req.method === "POST") {
      const { title, link, summary, tags } = json();
      if (typeof title !== "string" || typeof link !== "string" || !/^https?:\/\//.test(link))
        return fail(400, "bad_request", "title and an http(s) link are needed");
      const known = [...graph.rows.values()].find((row) => row.links.includes(link));
      if (known) return send(200, { id: known.id, created: false, rev: graph.rev });
      const row = add({
        title,
        kind: "site",
        tags: tags ?? [],
        summary: summary ?? "",
        digest: "",
        links: [link],
        related: [],
        text: "",
      });
      return send(201, { id: row.id, created: true, rev: graph.rev });
    }

    if (section === "rows" && id) {
      const row = graph.rows.get(id);
      if (!row) return fail(404, "not_found", "no such row");
      if (req.method === "GET") {
        const cut = partsOf(row);
        const { tables } = parseDigest(row.digest);
        const [table, entry] = [url.searchParams.get("table"), url.searchParams.get("entry")];
        if (table || entry) {
          const key = (entry ?? table ?? "").split("/")[0];
          const found = tables.find((candidate) => slug(candidate.name) === key);
          const entries = found?.entries.filter((line) => !entry || line.entry === entry);
          if (!found || !entries?.length)
            return fail(
              404,
              "not_found",
              `no ${entry ? `entry ${entry}` : `table ${table}`}; this row has the tables ${tables.map((candidate) => slug(candidate.name)).join(", ") || "(none)"}`,
            );
          const read: TableRead = {
            id: row.id,
            table: slug(found.name),
            columns: found.columns,
            entries,
            url: page(row),
          };
          return send(200, read);
        }
        const wanted = url.searchParams.get("part");
        if (wanted) {
          const range = /^(\d+)(?:-(\d+))?$/.exec(wanted);
          const [first, last] = [Number(range?.[1]), Number(range?.[2] ?? range?.[1])];
          const picked = cut.filter((entry) => entry.part >= first && entry.part <= last);
          if (!range || first > last || !picked.length) return fail(404, "not_found", "no such part");
          return send(200, {
            id: row.id,
            part: picked[0].part,
            to: picked[picked.length - 1].part,
            of: cut.length,
            heading: picked[0].heading,
            text: picked.map((entry) => entry.text).join("\n\n"),
            url: page(row),
          });
        }
        const view: ServiceRow = {
          id: row.id,
          title: row.title,
          kind: row.kind,
          list: row.list,
          url: page(row),
          tags: row.tags,
          links: row.links,
          summary: row.summary,
          digest: digestView(row),
          note: row.note,
          review: row.review ?? "not_reviewed",
          human_note: row.human_note ?? "",
          human_edited: row.human_edited ?? [],
          related: row.related.map(titleOf),
          cites: [],
          original: row.original
            ? { path: row.original.path, type: row.original.type, bytes: row.original.bytes }
            : null,
          parts: cut.map((entry) => ({
            part: entry.part,
            to: entry.part,
            heading: entry.heading,
            tokens: tokensOf(entry.text),
          })),
        };
        return send(200, view);
      }
      if (req.method === "PATCH") {
        const edit: RowEdit = json();
        if (
          (edit.summary !== undefined && row.human_edited?.includes("summary")) ||
          (edit.digest !== undefined && row.human_edited?.includes("digest"))
        )
          return fail(
            409,
            "human_edited",
            "a person rewrote this text; leave it, or suggest a change in meta",
          );
        for (const other of edit.related ?? [])
          if (!graph.rows.has(other)) return fail(400, "bad_request", `no row ${other} to relate`);
        const before = JSON.stringify(row);
        if (edit.title !== undefined) row.title = edit.title;
        if (edit.summary !== undefined) row.summary = edit.summary;
        if (edit.digest !== undefined) {
          const { kind, gist } = parseDigest(edit.digest);
          if (edit.digest.trim() && !(kind && gist))
            return fail(400, "bad_digest", "a digest needs a kind and a gist");
          row.digest = edit.digest;
        }
        if (edit.related) row.related = edit.related;
        const suggested: string[] = [];
        if (edit.tags) {
          // A token places only the rows it added; for the others the tags are proposals.
          if (row.from === token.name) row.tags = edit.tags;
          else {
            row.suggested_tags = edit.tags;
            suggested.push(...edit.tags);
          }
        }
        if (JSON.stringify(row) !== before) graph.rev += 1;
        const problems = edit.digest
          ? parseDigest(edit.digest).tables.flatMap((table) =>
              table.entries.length ? [] : [`table ${table.name} has no rows`],
            )
          : [];
        // Where the row could go: the other rows, the ones its digest names, and their groups.
        const others = [...graph.rows.values()].filter((other) => other.id !== row.id);
        const placement =
          edit.digest || edit.summary
            ? {
                near: others.slice(0, 5).map((other) => ({
                  row: other.id,
                  title: other.title,
                  group: other.tags[0] ?? "",
                  gist: parseDigest(other.digest).gist || other.summary,
                  similarity: 0.5,
                })),
                named: others
                  .filter((other) => row.digest.toLowerCase().includes(other.title.toLowerCase()))
                  .map((other) => ({ row: other.id, title: other.title })),
                linked: row.related.map((id) => ({ row: id, relation: "related" as const })),
                groups: [...new Set(others.map((other) => other.tags[0]).filter(Boolean))].map((path) => ({
                  path,
                  about: graph.groups.get(path) ?? "",
                  near: others.filter((other) => other.tags[0] === path).length,
                })),
              }
            : undefined;
        return send(200, {
          id: row.id,
          rev: graph.rev,
          suggested,
          ...(edit.digest !== undefined && { digest: { problems } }),
          ...(placement && { placement }),
        });
      }
    }
    return fail(404, "not_found");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    origin,
    requests,
    /** A new API token for `user`, optionally read-only or limited to some graphs. */
    issue(user = "test", options: { readOnly?: boolean; graphs?: string[]; name?: string } = {}) {
      const token = `lilac_at_${user}_${tokens.size}`;
      tokens.set(token, {
        user,
        name: options.name ?? `agent-${tokens.size}`,
        readOnly: options.readOnly ?? false,
        graphs: options.graphs,
      });
      return token;
    },
    revoke: (token: string) => tokens.delete(token),
    /** The person approves or denies an agent login, as on the site's approve page. */
    answerLogin(userCode: string, answer: "approved" | "denied") {
      for (const login of logins.values()) if (login.userCode === userCode) login.answer = answer;
    },
    logins,
    /** Rows the owner placed themselves (`from: "me"`), so a token may only suggest their groups. */
    seed(
      graph: string,
      rows: {
        id: string;
        title: string;
        text?: string;
        tags?: string[];
        summary?: string;
        related?: string[];
        review?: Review;
        human_note?: string;
        human_edited?: string[];
      }[],
      options: { user?: string; about?: string; groups?: Record<string, string> } = {},
    ) {
      const key = `${options.user ?? "test"}/${graph}`;
      const stored = graphs.get(key) ?? {
        about: options.about ?? "",
        groups: new Map(Object.entries(options.groups ?? {})),
        rows: new Map(),
        rev: 0,
      };
      for (const row of rows) {
        stored.rows.set(row.id, {
          kind: "paper",
          list: "items",
          suggested_tags: [],
          note: "",
          links: [],
          from: "me",
          date: "2026-11-01",
          ...row,
          tags: row.tags ?? [],
          summary: row.summary ?? "",
          digest: "",
          related: row.related ?? [],
          text: row.text ?? "",
        });
        stored.rev += 1;
      }
      graphs.set(key, stored);
    },
    /** A graph as stored, for assertions. */
    graph: (name: string, user = "test") => graphs.get(`${user}/${name}`),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
