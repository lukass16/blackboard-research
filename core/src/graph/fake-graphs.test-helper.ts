import { createHash } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import type { GraphRow } from "../remote/wire.js";

/**
 * A fake of the platform's graph routes (lilac-platform PR 11) for tests: `GET /v1/graphs/:name?since=`
 * and `POST /v1/graphs/:name/push`, in memory, on a loopback port, with the contract's checks. The token
 * is `token-<user>`, and each user sees only their own graphs. It also fakes the row file routes (PR 24):
 * `GET` and `PUT .../rows/:id/artefact` and `.../pdf`, where a write must name the hash it read. And the
 * row-less conversions: `POST /v1/conversions` (PDF bytes, id = their sha256), `GET /v1/conversions/:id`
 * and `.../artefact`. A job only queues; `finishConversion` plays the server's converter.
 */

type StoredFile = { body: Buffer; sha256: string; source: string };
type Stored = {
  rev: number;
  config: string;
  rows: Map<string, GraphRow>;
  files: Map<string, StoredFile>; // keyed "<row>/<artefact|pdf>"
};

const sha256 = (body: Buffer) => createHash("sha256").update(body).digest("hex");

/** Store a row's file, note it in the row, and bump the graph, as the server's write does. */
function putFile(graph: Stored, id: string, kind: string, body: Buffer, source: string) {
  const file = { body, sha256: sha256(body), source };
  graph.files.set(`${id}/${kind}`, file);
  graph.rev += 1;
  const row = graph.rows.get(id) as GraphRow;
  const columns = {
    ...row.columns,
    [kind]: { sha256: file.sha256, bytes: body.length, ...(kind === "pdf" ? { from: source } : {}) },
  };
  graph.rows.set(id, { ...row, content: noteFile(row.content, kind, file), columns, rev: graph.rev });
  return { sha256: file.sha256, bytes: body.length, rev: graph.rev };
}

/** The row with its frontmatter's `kind` column set the way the server writes it: one flow-style line. */
function noteFile(content: string, kind: string, file: StoredFile) {
  const from = kind === "pdf" ? `, from: ${file.source}` : "";
  const line = `${kind}: {sha256: ${file.sha256}, bytes: ${file.body.length}${from}}`;
  const end = content.indexOf("\n---\n", 4);
  const front = content.slice(0, end);
  const next = new RegExp(`^${kind}: .*$`, "m").test(front)
    ? front.replace(new RegExp(`^${kind}: .*$`, "m"), line)
    : `${front}\n${line}`;
  return next + content.slice(end);
}

/** Drop a row's file and its note in the row, and bump the graph, as the server's delete does. */
function removeFile(graph: Stored, id: string, kind: string) {
  graph.files.delete(`${id}/${kind}`);
  graph.rev += 1;
  const row = graph.rows.get(id) as GraphRow;
  // The server also clears the artefact's conversion note, so Convert can run again.
  const { [kind]: _removed, conversion: _conversion, ...columns } = row.columns;
  const content = row.content.replace(new RegExp(`^(${kind}|conversion): .*\\n`, "gm"), "");
  graph.rows.set(id, { ...row, content, columns, rev: graph.rev });
  return { rev: graph.rev };
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MAX_BODY = 10 * 1024 * 1024;
const MAX_FILE = 50 * 1024 * 1024;

export type FakeGraphs = Awaited<ReturnType<typeof startFakeGraphs>>;

export async function startFakeGraphs() {
  const graphs = new Map<string, Stored>(); // keyed "<user>/<name>"
  const requests: { method: string; url: string; rows?: number }[] = [];
  // Row-less conversion jobs, keyed "<user>/<pdf sha256>".
  const conversions = new Map<string, { state: string; title?: string; arxiv?: string; artefact?: Buffer }>();
  // Every API token made, so a test can check what reached the logs.
  const made: string[] = [];
  let onPush: (() => void) | undefined;
  let onFilePut: (() => void) | undefined;

  const server = createServer(async (req: IncomingMessage, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const fail = (status: number, error: string, extra: object = {}) =>
      send(status, { error, message: error, ...extra });

    const url = new URL(req.url ?? "/", "http://fake");
    // A signed link carries its own proof, so it takes no token.
    const signed = /^\/files\/([^/]+)\/([^/]+)\/([^/]+)\.pdf$/.exec(url.pathname);
    if (signed) {
      const [, who, graph, row] = signed.map(decodeURIComponent);
      const file = graphs.get(`${who}/${graph}`)?.files.get(`${row}/pdf`);
      if (!file) return fail(404, "not_found");
      res.writeHead(200, { "content-type": "application/pdf" });
      return res.end(file.body);
    }
    const user = req.headers.authorization?.match(/^Bearer token-(.+)$/)?.[1];
    if (!user) return fail(401, "unauthorized");

    if (url.pathname === "/v1/conversions" && req.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const pdf = Buffer.concat(chunks);
      requests.push({ method: "POST", url: `${url.pathname}${url.search}` });
      if (!pdf.subarray(0, 5).equals(Buffer.from("%PDF-"))) return fail(400, "bad_file");
      const id = createHash("sha256").update(pdf).digest("hex");
      const known = conversions.get(`${user}/${id}`);
      if (!known) {
        const query = url.searchParams;
        conversions.set(`${user}/${id}`, {
          state: "queued",
          title: query.get("title") ?? undefined,
          arxiv: query.get("arxiv") ?? undefined,
        });
      }
      return send(200, { id, state: known?.state ?? "queued" });
    }
    const conversion = /^\/v1\/conversions\/([0-9a-f]{64})(\/artefact)?$/.exec(url.pathname);
    if (conversion && req.method === "GET") {
      requests.push({ method: "GET", url: url.pathname });
      const job = conversions.get(`${user}/${conversion[1]}`);
      if (!job) return fail(404, "not_found");
      if (!conversion[2]) return send(200, { state: job.state });
      if (!job.artefact) return fail(404, "not_found");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(job.artefact);
    }

    // The app login may make a token for one graph that exists, shown once. Anything broader is refused.
    if (url.pathname === "/v1/api-tokens" && req.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const { name, graphs: wanted, readOnly } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      requests.push({ method: "POST", url: url.pathname });
      if (!Array.isArray(wanted) || wanted.length !== 1 || !graphs.has(`${user}/${wanted[0]}`))
        return fail(403, "forbidden");
      const token = `lilac_at_${createHash("sha256").update(`${user}${name}${made.length}`).digest("hex").slice(0, 24)}`;
      made.push(token);
      return send(201, {
        apiToken: { id: `at-${made.length}`, name, graphs: wanted, readOnly: Boolean(readOnly) },
        token,
      });
    }

    // `GET .../files` lists the originals; `PUT .../files?path=` makes the row `file:<path>` or changes its file.
    const filesRoute = /^\/v1\/graphs\/([^/]+)\/files$/.exec(url.pathname);
    if (filesRoute) {
      const graph = graphs.get(`${user}/${decodeURIComponent(filesRoute[1])}`);
      if (!graph) return fail(404, "not_found");
      if (req.method === "GET")
        return send(200, {
          files: [...graph.files]
            .filter(([key]) => key.endsWith("/original"))
            .map(([key, file]) => ({
              path: file.source,
              row: key.split("/")[0],
              sha256: file.sha256,
              bytes: file.body.length,
            })),
        });
      if (req.method === "PUT") {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = Buffer.concat(chunks);
        const filePath = url.searchParams.get("path") ?? "";
        const type = req.headers["content-type"] ?? "application/octet-stream";
        requests.push({ method: "PUT", url: `${url.pathname}${url.search}` });
        const id = filePath
          .replace(/\.[^.]+$/, "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-");
        const created = !graph.rows.has(id);
        const sha = sha256(body);
        if (!created && graph.files.get(`${id}/original`)?.sha256 === sha)
          return send(200, {
            id,
            created: false,
            changed: false,
            sha256: sha,
            bytes: body.length,
            rev: graph.rev,
          });
        graph.rev += 1;
        graph.files.set(`${id}/original`, { body, sha256: sha, source: filePath });
        const original = `{path: ${filePath}, type: ${type}, bytes: ${body.length}, sha256: ${sha}}`;
        graph.rows.set(id, {
          id,
          list: "items",
          format: "md",
          content: `---\ntitle: ${filePath}\nkind: doc\nlinks:\n  - file:${filePath}\nadded: 2026-11-29\noriginal: ${original}\n---\n`,
          columns: {
            title: filePath,
            kind: "doc",
            links: [`file:${filePath}`],
            original: { path: filePath, type, bytes: body.length, sha256: sha },
          },
          rev: graph.rev,
        });
        return send(created ? 201 : 200, {
          id,
          created,
          changed: true,
          sha256: sha,
          bytes: body.length,
          rev: graph.rev,
        });
      }
    }

    const rowFile = /^\/v1\/graphs\/([^/]+)\/rows\/([^/]+)\/(artefact|pdf|original)$/.exec(url.pathname);
    if (rowFile) {
      const [, name, id, kind] = rowFile.map(decodeURIComponent);
      const graph = graphs.get(`${user}/${name}`);
      const stored = graph?.files.get(`${id}/${kind}`);
      if (req.method === "GET") {
        requests.push({ method: "GET", url: url.pathname });
        if (!stored) return fail(404, "not_found");
        if (kind === "pdf")
          return send(200, {
            sha256: stored.sha256,
            bytes: stored.body.length,
            source: stored.source,
            url: `${origin}/files/${encodeURIComponent(user)}/${encodeURIComponent(name)}/${encodeURIComponent(id)}.pdf`,
            expiresIn: 300,
          });
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", etag: `"${stored.sha256}"` });
        return res.end(stored.body);
      }
      if (req.method === "PUT") {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > MAX_FILE) return fail(413, "file_too_large");
          chunks.push(chunk);
        }
        const body = Buffer.concat(chunks);
        requests.push({ method: "PUT", url: url.pathname });
        onFilePut?.();
        const ifMatch = (req.headers["if-match"] as string | undefined)?.replace(/^"|"$/g, "");
        const base = req.headers["if-none-match"] === "*" ? "none" : ifMatch;
        if (!base) return fail(428, "precondition_required");
        const current = graph?.files.get(`${id}/${kind}`);
        if (!graph?.rows.has(id)) return fail(404, "not_found");
        if (!body.length) return fail(400, "empty_file");
        const looksRight =
          kind === "pdf"
            ? body.subarray(0, 5).toString("latin1") === "%PDF-"
            : /<[a-z!]/i.test(body.toString("utf8"));
        if (!looksRight) return fail(400, "bad_file");
        if ((current?.sha256 ?? "none") !== base)
          return fail(412, "changed", { message: "the file changed since you read it; read it again" });
        return send(200, putFile(graph, id, kind, body, "upload"));
      }
      if (req.method === "DELETE") {
        requests.push({ method: "DELETE", url: url.pathname });
        const ifMatch = (req.headers["if-match"] as string | undefined)?.replace(/^"|"$/g, "");
        if (!ifMatch) return fail(428, "precondition_required");
        if (!graph || !stored) return fail(404, "not_found");
        if (stored.sha256 !== ifMatch) return fail(412, "changed");
        return send(200, removeFile(graph, id, kind));
      }
    }

    const match = /^\/v1\/graphs\/([^/]+?)(\/push)?$/.exec(url.pathname);
    if (!match) return fail(404, "not_found");
    const name = decodeURIComponent(match[1]);
    if (!NAME.test(name)) return fail(400, "bad_request");
    const key = `${user}/${name}`;

    if (req.method === "GET" && !match[2]) {
      requests.push({ method: "GET", url: `${url.pathname}${url.search}` });
      const graph = graphs.get(key);
      if (!graph) return fail(404, "not_found");
      const since = Number(url.searchParams.get("since") ?? 0);
      if (!Number.isInteger(since) || since < 0) return fail(400, "bad_request");
      const rows = [...graph.rows.values()]
        .filter((row) => row.rev > since)
        .sort((a, b) => a.id.localeCompare(b.id));
      return send(200, { rev: graph.rev, config: graph.config, rows });
    }

    if (req.method === "POST" && match[2]) {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY) return fail(413, "too_large");
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      requests.push({ method: "POST", url: url.pathname, rows: body.rows?.length });
      onPush?.();

      if (typeof body.baseRev !== "number" || typeof body.config !== "string" || !Array.isArray(body.rows))
        return fail(400, "bad_request");
      const seen = new Set<string>();
      for (const row of body.rows) {
        const idOk = typeof row.id === "string" && row.id && row.id.length <= 200 && !/[/\\]/.test(row.id);
        const listOk = ["backlog", "items", "archive"].includes(row.list);
        const columnsOk =
          typeof row.columns === "object" && row.columns !== null && !Array.isArray(row.columns);
        if (!idOk || !listOk || typeof row.content !== "string" || !columnsOk || seen.has(row.id))
          return fail(400, "bad_request");
        seen.add(row.id);
      }

      const graph = graphs.get(key);
      if (body.baseRev !== (graph?.rev ?? 0)) return fail(409, "stale", { rev: graph?.rev ?? 0 });
      const next = graph ?? { rev: 0, config: "", rows: new Map<string, GraphRow>(), files: new Map() };
      next.rev += 1;
      next.config = body.config;
      for (const row of body.rows) {
        // jsonb does not keep key order, so a round trip sorts the keys.
        const columns = Object.fromEntries(
          Object.entries(row.columns).sort(([a], [b]) => a.localeCompare(b)),
        );
        next.rows.set(row.id, { ...row, format: row.format ?? "md", columns, rev: next.rev });
      }
      graphs.set(key, next);
      return send(200, { rev: next.rev });
    }
    return fail(404, "not_found");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    origin,
    requests,
    made,
    /** Run `act` on each push request, before the server checks its `baseRev`: another writer got in first. */
    onPush(act: (() => void) | undefined) {
      onPush = act;
    },
    /** Run `act` on each file write, before the server checks its hash: another writer got in first. */
    onFilePut(act: (() => void) | undefined) {
      onFilePut = act;
    },
    /** Another writer's accepted write of a row's file (the row must exist). Answers the new hash. */
    putFile(name: string, id: string, kind: "artefact" | "pdf", body: string | Buffer, user = "test") {
      const graph = graphs.get(`${user}/${name}`) as Stored;
      return putFile(graph, id, kind, Buffer.from(body), "upload").sha256;
    },
    /** The converter finishing a row-less job: its artefact is ready. */
    finishConversion(id: string, html: string, user = "test") {
      const job = conversions.get(`${user}/${id}`);
      if (job) Object.assign(job, { state: "ready", artefact: Buffer.from(html) });
    },
    /** A row-less job as the server holds it, for assertions. */
    conversion: (id: string, user = "test") => conversions.get(`${user}/${id}`),
    /** A row's stored file, for assertions. */
    file: (name: string, id: string, kind: "artefact" | "pdf", user = "test") =>
      graphs.get(`${user}/${name}`)?.files.get(`${id}/${kind}`)?.body,
    /** Another writer's accepted push of `rows` to graph `name`. */
    seed(name: string, rows: Pick<GraphRow, "id" | "list" | "content" | "columns">[], user = "test") {
      const key = `${user}/${name}`;
      const graph = graphs.get(key) ?? {
        rev: 0,
        config: 'name = "' + name + '"\n',
        rows: new Map<string, GraphRow>(),
        files: new Map(),
      };
      graph.rev += 1;
      for (const row of rows) graph.rows.set(row.id, { format: "md", ...row, rev: graph.rev });
      graphs.set(key, graph);
    },
    /** A graph as stored, for assertions. */
    graph: (name: string, user = "test") => graphs.get(`${user}/${name}`),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
