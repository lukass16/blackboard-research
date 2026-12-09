import { PROTOCOL_VERSION } from "../protocol.js";
import type {
  ApiTokenMade,
  Conversion,
  DigestWork,
  Environment,
  FileListing,
  FileWrite,
  FileWritten,
  GraphMap,
  GraphPull,
  GraphPush,
  GraphPushResult,
  LinkWrite,
  LoginPoll,
  LoginStart,
  Machine,
  PdfJob,
  PdfLink,
  ProjectInfo,
  Roster,
  RosterSave,
  RosterSummary,
  RosterVersion,
  RowEdit,
  RowEdited,
  RowPart,
  ServerMeta,
  ServiceGraph,
  ServiceRow,
  ServiceSearch,
  StreamTicket,
  SyncPatch,
  SyncProject,
  SyncPull,
  SyncSend,
  SyncSent,
  TableList,
  TableRead,
} from "./wire.js";

/**
 * The control plane's HTTP API (wire contract §1-§4, §6). The caller brings `fetch`: the CLI one goes
 * through a proxy when `HTTPS_PROXY` is set (`net.ts`), the desktop shell uses Electron's. That keeps this
 * file free of dependencies, so the desktop shell can import it.
 */

export type Fetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string | Uint8Array<ArrayBuffer> },
) => Promise<{ status: number; text(): Promise<string>; arrayBuffer(): Promise<ArrayBuffer> }>;

/** A non-2xx answer. `code` is the contract's error code (`environment_offline`, `unauthorized`, ...). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** The current version a 409 `stale` roster save names. */
    readonly version?: number,
  ) {
    super(message);
  }
}

/** The WebSocket address on the same origin: `https` becomes `wss`, `http` becomes `ws`. */
export function websocketUrl(server: string, route: string) {
  return `${server.replace(/^http/, "ws")}${route}`;
}

/** Why this Lilac cannot talk to a server, or `undefined` when its protocol version is in range. */
export function protocolProblem(meta: ServerMeta, version = PROTOCOL_VERSION): string | undefined {
  if (version < meta.protocol.min) return "This Lilac is too old for the server. Run `lilac update`.";
  if (version > meta.protocol.current) return "This Lilac is newer than the server supports.";
}

/** The contract's error for a non-2xx answer with this body. */
function apiError(status: number, text: string) {
  const parsed = text ? JSON.parse(text) : undefined;
  return new ApiError(
    status,
    parsed?.error ?? "http_error",
    parsed?.message ?? `The server answered ${status}`,
    typeof parsed?.version === "number" ? parsed.version : undefined,
  );
}

export type ControlPlane = ReturnType<typeof controlPlane>;

/** Calls to `server`. `token` is the machine token; the login routes work without it. */
export function controlPlane({ server, token, fetch }: { server: string; token?: string; fetch: Fetch }) {
  /** The answer's text, or the contract's error for a non-2xx one. */
  async function send(
    method: string,
    route: string,
    headers: Record<string, string>,
    body?: string | Uint8Array<ArrayBuffer>,
  ) {
    if (token) headers.authorization = `Bearer ${token}`;
    const response = await fetch(`${server}${route}`, { method, headers, body });
    const text = await response.text();
    if (response.status >= 200 && response.status < 300) return text;
    throw apiError(response.status, text);
  }
  async function call<T>(method: string, route: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";
    const text = await send(method, route, headers, body === undefined ? undefined : JSON.stringify(body));
    return (text ? JSON.parse(text) : undefined) as T;
  }
  const rowFile = (name: string, id: string, file: "artefact" | "pdf" | "original") =>
    `/v1/graphs/${encodeURIComponent(name)}/rows/${encodeURIComponent(id)}/${file}`;
  /** A write names the version it read: that file's sha256, or `none` when the row has no file yet. */
  const writeBase = (base: string): Record<string, string> =>
    base === "none" ? { "if-none-match": "*" } : { "if-match": `"${base}"` };
  const env = (id: string) => `/v1/environments/${encodeURIComponent(id)}`;
  const graph = (name: string) => `/v1/graphs/${encodeURIComponent(name)}`;

  return {
    meta: () => call<ServerMeta>("GET", "/v1/meta"),
    /** An `agent` login asks for an API token instead of a machine, and may name graphs the user has. */
    loginStart: (body: {
      machineName: string;
      client: "cli" | "app" | "agent";
      os: string;
      arch: string;
      graphs?: string[];
    }) => call<LoginStart>("POST", "/v1/login/start", body),
    loginPoll: (deviceCode: string) => call<LoginPoll>("POST", "/v1/login/poll", { deviceCode }),
    me: () => call<{ userId: string; machineId: string | null }>("GET", "/v1/me"),
    machines: () => call<Machine[]>("GET", "/v1/machines"),
    revokeMachine: (id: string) => call<void>("DELETE", `/v1/machines/${encodeURIComponent(id)}`),
    environments: () => call<Environment[]>("GET", "/v1/environments"),
    /** With `projectId` the environment joins that synced project; it needs `gitUrl`, and a worker on protocol 2 (else 409 `worker_too_old`). */
    createProject: (
      id: string,
      body: { name?: string; path?: string; gitUrl?: string; projectId?: string },
    ) => call<{ project: ProjectInfo }>("POST", `${env(id)}/projects`, body),
    closeProject: (id: string, path: string) => call<object>("POST", `${env(id)}/projects/close`, { path }),
    /** The caller's saved teams. */
    rosters: () => call<RosterSummary[]>("GET", "/v1/rosters"),
    /** The newest version, or `version` when it is still kept (else a 404). */
    getRoster: (name: string, version?: number) =>
      call<Roster>("GET", `/v1/rosters/${encodeURIComponent(name)}${version ? `?version=${version}` : ""}`),
    rosterVersions: (name: string) =>
      call<RosterVersion[]>("GET", `/v1/rosters/${encodeURIComponent(name)}/versions`),
    /** A stale `baseVersion` is a 409 with code `stale` and the current `version`. The caller never merges. */
    saveRoster: (name: string, body: RosterSave) =>
      call<{ version: number }>("PUT", `/v1/rosters/${encodeURIComponent(name)}`, body),
    deleteRoster: (name: string) => call<void>("DELETE", `/v1/rosters/${encodeURIComponent(name)}`),
    /** The rows of a graph changed after `since`. A graph the caller does not have is a 404. */
    pullGraph: (name: string, since: number) =>
      call<GraphPull>("GET", `/v1/graphs/${encodeURIComponent(name)}?since=${since}`),
    /** A stale `baseRev` is a 409 with code `stale`. The caller pulls and tries again. */
    pushGraph: (name: string, body: GraphPush) =>
      call<GraphPushResult>("POST", `/v1/graphs/${encodeURIComponent(name)}/push`, body),
    /** The caller's synced projects. */
    syncProjects: () => call<SyncProject[]>("GET", "/v1/projects"),
    createSyncProject: (name: string) => call<SyncProject>("POST", "/v1/projects", { name }),
    /** Removes the platform's copy of the chat. Every machine keeps its own file. */
    deleteSyncProject: (id: string) => call<void>("DELETE", `/v1/projects/${encodeURIComponent(id)}`),
    syncProject: (id: string) => call<SyncProject>("GET", `/v1/projects/${encodeURIComponent(id)}`),
    /** Where agents run. A bad machine (not an environment, or revoked) is a 400. `rev` bumps on the change. */
    patchSyncProject: (id: string, body: SyncPatch) =>
      call<SyncProject>("PATCH", `/v1/projects/${encodeURIComponent(id)}`, body),
    sendLines: (id: string, body: SyncSend) =>
      call<SyncSent>("POST", `/v1/projects/${encodeURIComponent(id)}/lines`, body),
    /** Waits up to `wait` seconds (at most 25) for a line after `after`, so a new one arrives within seconds. */
    pullLines: (id: string, after: number, wait = 0) =>
      call<SyncPull>("GET", `/v1/projects/${encodeURIComponent(id)}/lines?after=${after}&wait=${wait}`),
    /** The graphs this token reaches. */
    graphs: () => call<ServiceGraph[]>("GET", "/v1/graphs"),
    /** Make a graph with its one line `about`. One that exists keeps its rows and takes the new line. */
    putGraph: (name: string, about?: string) =>
      call<{ created: boolean; rev: number }>("PUT", graph(name), about === undefined ? {} : { about }),
    /** Set the one line of a group (a tag path such as `tasks/design`). Empty text removes it. */
    putGroup: (name: string, path: string, about: string) =>
      call<{ rev: number }>(
        "PUT",
        `${graph(name)}/groups/${path.split("/").map(encodeURIComponent).join("/")}`,
        {
          about,
        },
      ),
    /** What the graph is about, its groups as a tree, its newest rows and its size. */
    graphMap: (name: string, query: Record<string, string> = {}) =>
      call<GraphMap>("GET", `${graph(name)}/map?${new URLSearchParams(query)}`),
    /** One digest table across rows (`table` and the filters go in `query`). */
    tableList: (name: string, query: Record<string, string>) =>
      call<TableList>("GET", `${graph(name)}/entries?${new URLSearchParams(query)}`),
    /** The rows with no digest, a stale one or problems; `state=all` lists every row. */
    digestWork: (name: string, state: "missing" | "all" = "missing") =>
      call<DigestWork>("GET", `${graph(name)}/digests?state=${state}`),
    /** The best passages for a question within `budget` tokens, and the rows one step from them. */
    searchPassages: (name: string, query: Record<string, string>) =>
      call<ServiceSearch>("GET", `${graph(name)}/passages?${new URLSearchParams(query)}`),
    readRow: (name: string, id: string) =>
      call<ServiceRow>("GET", `${graph(name)}/rows/${encodeURIComponent(id)}`),
    /** One part of a row, or a range `3-5`. A part past the end is a 404. */
    readPart: (name: string, id: string, part: string) =>
      call<RowPart>("GET", `${graph(name)}/rows/${encodeURIComponent(id)}?part=${part}`),
    /** One table of a row's digest (`tasks`) or one entry (`tasks/slug`). A miss is a 404 naming the row's tables. */
    readTable: (name: string, id: string, pick: { table: string } | { entry: string }) =>
      call<TableRead>("GET", `${graph(name)}/rows/${encodeURIComponent(id)}?${new URLSearchParams(pick)}`),
    editRow: (name: string, id: string, edit: RowEdit) =>
      call<RowEdited>("PATCH", `${graph(name)}/rows/${encodeURIComponent(id)}`, edit),
    /** A row for a web link; the same link twice is one row. */
    addLink: (name: string, body: { title: string; link: string; summary?: string; tags?: string[] }) =>
      call<LinkWrite>("POST", `${graph(name)}/rows`, body),
    /** A token for one graph that exists. The app login may make nothing broader: that is a 403. */
    createApiToken: (body: { name: string; graphs: [string]; readOnly?: boolean }) =>
      call<ApiTokenMade>("POST", "/v1/api-tokens", body),
    /** Path, row and sha256 of every original in the graph. */
    listFiles: (name: string) => call<FileListing>("GET", `${graph(name)}/files`),
    /** One file at `path` as a row. The same bytes again change nothing; `group` places a new row only. */
    putFile: async (
      name: string,
      body: { path: string; type: string; bytes: Uint8Array<ArrayBuffer>; group?: string; title?: string },
    ) => {
      const query = new URLSearchParams({
        path: body.path,
        ...(body.group ? { group: body.group } : {}),
        ...(body.title ? { title: body.title } : {}),
      });
      return JSON.parse(
        await send(
          "PUT",
          `${graph(name)}/files?${query}`,
          { accept: "application/json", "content-type": body.type },
          body.bytes,
        ),
      ) as FileWrite;
    },
    /** The file a row is, as stored. A row with none is a 404. */
    getOriginal: async (name: string, id: string) => {
      const response = await fetch(`${server}${rowFile(name, id, "original")}`, {
        method: "GET",
        headers: token ? { authorization: `Bearer ${token}` } : {},
      });
      if (response.status !== 200) throw apiError(response.status, await response.text());
      return new Uint8Array(await response.arrayBuffer());
    },
    /** A row's HTML artefact, as stored. A row with none is a 404. */
    getArtefact: (name: string, id: string) =>
      send("GET", rowFile(name, id, "artefact"), { accept: "text/html" }),
    /** Replace the artefact if it is still the version `base` names; else a 412 with code `changed`. */
    putArtefact: async (name: string, id: string, html: string, base: string) =>
      JSON.parse(
        await send(
          "PUT",
          rowFile(name, id, "artefact"),
          { ...writeBase(base), "content-type": "text/html" },
          html,
        ),
      ) as FileWritten,
    /** Remove the artefact if it is still the version `base` names (else a 412 `changed`). A row with none is a 404. */
    deleteArtefact: async (name: string, id: string, base: string) => {
      await send("DELETE", rowFile(name, id, "artefact"), writeBase(base));
    },
    /** A short-lived link to a row's PDF, with its hash and size. A row with none is a 404. */
    getPdfLink: (name: string, id: string) => call<PdfLink>("GET", rowFile(name, id, "pdf")),
    putPdf: async (name: string, id: string, pdf: Uint8Array<ArrayBuffer>, base: string) =>
      JSON.parse(
        await send(
          "PUT",
          rowFile(name, id, "pdf"),
          { ...writeBase(base), "content-type": "application/pdf" },
          pdf,
        ),
      ) as FileWritten,
    /**
     * Queue a PDF's conversion to an artefact, outside any graph. Its id is the PDF's sha256, so the same PDF
     * never queues twice. A person's request passes the monthly cap. `arxiv` lets arXiv's own HTML convert it free.
     */
    convertPdf: async (pdf: Uint8Array<ArrayBuffer>, about: { title?: string; arxiv?: string }) => {
      const query = new URLSearchParams(
        Object.entries(about).filter(([, value]) => value) as [string, string][],
      );
      return JSON.parse(
        await send(
          "POST",
          `/v1/conversions?${query}`,
          { accept: "application/json", "content-type": "application/pdf" },
          pdf,
        ),
      ) as PdfJob;
    },
    /** Where a PDF's conversion stands. A PDF never sent is a 404. */
    getConversion: (id: string) => call<Conversion>("GET", `/v1/conversions/${encodeURIComponent(id)}`),
    /** The finished artefact of a PDF's conversion. Before it is ready, a 404. */
    getConversionArtefact: (id: string) =>
      send("GET", `/v1/conversions/${encodeURIComponent(id)}/artefact`, { accept: "text/html" }),
    /** The bytes behind a signed link. No token goes along: the link carries its own proof. */
    async download(url: string) {
      const response = await fetch(url, { method: "GET", headers: {} });
      if (response.status !== 200)
        throw new ApiError(response.status, "http_error", `The download answered ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    },
    /** A one-time relay address for one project's core. Speak the core's own protocol on it. */
    openStream: (id: string, path: string) =>
      call<StreamTicket>("POST", `${env(id)}/streams`, { project: { path }, encryption: "none" }),
  };
}
