import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Http } from "../literature/http.js";
import type { Project } from "../project.js";
import { resolveInProject } from "../project.js";
import {
  GRAPH_TIMELINE_BINS,
  type GraphSummary,
  graphLabel,
  isPersonalGraph,
  PERSONAL_GRAPH,
} from "../protocol.js";
import type { ControlPlane } from "../remote/api.js";
import { LITERATURE_HOSTS } from "../sandbox/network.js";
import { buildGraph } from "./build.js";
import { PDFS_DIR, sha } from "./files.js";
import { linkItem } from "./link.js";
import { contentType, MAX_FILE_BYTES } from "./service/files.js";
import {
  GRAPH_FILE,
  GRAPHS_DIR,
  type Graph,
  GraphError,
  ignoreGraphsDir,
  initGraph,
  openGraph,
} from "./store.js";
import { cloneGraph, type GraphRemote, pdfOfRow, pushGraph } from "./sync.js";
import { type GraphFile, type Item, LISTS, type List } from "./types.js";

/**
 * The project's graph clones, as the app uses them: read the built graph, make the few edits the window
 * offers, and report every change, whoever made it (a terminal command, an agent, a sync). The clones are
 * the same folders `lilac graph` works on, so this adds no state of its own. While the user is signed in
 * it also keeps each synced clone in step with the database.
 */

/** What the window may change on a row. Anything else on the wire is ignored. */
export type GraphPatch = { read?: boolean; cites?: string[]; related?: string[] };

/** The signed-in account's server and client, or nothing when nobody is signed in. */
export type GraphAccount = { server: string; remote: GraphRemote };

type Options = {
  account?: () => Promise<GraphAccount | undefined>;
  // The native graph API key's account (LILAC_API_TOKEN or the key `lilac graph login` saved). Absent: no key.
  keyed?: () => Promise<(GraphAccount & { remote: Pick<ControlPlane, "graphs"> }) | undefined>;
  // Folder of the user's personal graphs (outside the project). Absent: the project has only its own.
  personalDir?: string;
  // Quiet time after the last local change before the clone is synced.
  syncDelayMs?: number;
  onError?: (error: unknown) => void;
  // The literature door. With it, papers never scanned for citations are scanned when the project opens.
  http?: Http;
};

// One line, so it fits on a card and in a prompt.
const ABOUT_MAX = 160;
// Where a row's own file is kept once opened, like the PDFs: it comes from the database, so `.cache/`.
const ORIGINALS_DIR = path.join(".cache", "originals");
// The folder name of a graph: lowercase words joined by hyphens.
const GRAPH_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SYNC_DELAY_MS = 5000;
const CHANGE_DELAY_MS = 100;

export function openGraphs(project: Pick<Project, "root" | "onPathChange">, options: Options = {}) {
  const { account, keyed, personalDir, syncDelayMs = SYNC_DELAY_MS, onError = () => {}, http } = options;
  const base = path.join(project.root, GRAPHS_DIR);
  const changeTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const syncTimers = new Map<string, ReturnType<typeof setTimeout>>();
  let onChange: (name: string) => void = () => {};

  /** The clone's folder. A ref is one folder under `.lilac/graphs/` (or the personal folder), never a path. */
  async function dirOf(ref: string) {
    const root = isPersonalGraph(ref) ? personalDir : base;
    const name = graphLabel(ref);
    if (!root) throw new GraphError(`No graph ${ref}.`, 4);
    const dir = path.join(root, name);
    if (path.relative(root, dir) !== name || !(await stat(path.join(dir, GRAPH_FILE)).catch(() => undefined)))
      throw new GraphError(`No graph ${ref}.`, 4);
    return dir;
  }

  /** Graphs the key reaches. A failed lookup (offline, a refused key) just leaves them out. */
  const keyedGraphs = async () => (await (await keyed?.())?.remote.graphs().catch(() => [])) ?? [];

  const read = async (name: string): Promise<GraphFile> => {
    // A graph only the key's account has is cloned into the project the first time it is opened.
    const account = await keyed?.();
    if (account && !isPersonalGraph(name) && !(await dirOf(name).catch(() => undefined))) {
      await ignoreGraphsDir(project.root);
      await cloneGraph({ dir: path.join(base, name), name, server: account.server, remote: account.remote });
    }
    const graph = await openGraph(await dirOf(name));
    return buildGraph(graph.config, graph.list());
  };

  /** Pull then push. `push` pulls first, so the clone is current before it sends anything. */
  async function sync(name: string) {
    const signedIn = await account?.();
    if (!signedIn) throw new GraphError("Not signed in. Run `lilac login`.");
    const dir = await dirOf(name);
    return pushGraph({ dir, name: graphLabel(name), server: signedIn.server, remote: signedIn.remote });
  }

  /** Only a clone that has synced before follows the database by itself. The first push stays the user's call. */
  const isLinked = async (name: string) =>
    Boolean(
      await dirOf(name)
        .then((dir) => stat(path.join(dir, ".sync.json")))
        .catch(() => false),
    );
  async function syncIfLinked(name: string) {
    if (!(await isLinked(name))) return;
    if (await account?.()) await sync(name);
  }

  /** The signed-in target for one clone, or the sign-in hint. */
  async function targetOf(name: string) {
    const signedIn = await account?.();
    if (!signedIn) throw new GraphError("Not signed in. Run `lilac login`.");
    return {
      dir: await dirOf(name),
      name: graphLabel(name),
      server: signedIn.server,
      remote: signedIn.remote,
    };
  }

  // A burst of file events is one change. Our own sync's writes come back here and settle in a no-op sync.
  project.onPathChange((relative) => {
    const [dot, graphs, name, ...inside] = relative.split(path.sep);
    if (`${dot}/${graphs}` !== GRAPHS_DIR || !name || inside[0] === ".cache" || inside[0] === ".sync.json")
      return;
    clearTimeout(changeTimers.get(name));
    changeTimers.set(
      name,
      setTimeout(() => {
        changeTimers.delete(name);
        onChange(name);
      }, CHANGE_DELAY_MS),
    );
    clearTimeout(syncTimers.get(name));
    syncTimers.set(
      name,
      setTimeout(() => {
        syncTimers.delete(name);
        syncIfLinked(name).catch(onError);
      }, syncDelayMs),
    );
  });

  /**
   * Scan the papers of a graph that were never scanned for citations (rows from before linking existed, or
   * pulled from the platform). A scanned row is stamped, so running this again finds nothing to do, and a
   * scan that could not reach OpenAlex leaves the row for the next run.
   */
  async function linkUnlinked(name: string) {
    if (!http) return;
    const graph = await openGraph(await dirOf(name));
    const run = { http, gate: (host: string) => LITERATURE_HOSTS.includes(host), project: project.root };
    for (const row of graph.list("items"))
      if (row.kind === "paper" && !row.linked) await linkItem(graph, graph.resolve(row.id), run);
  }

  async function list(): Promise<GraphSummary[]> {
    const [project, personal] = await Promise.all([
      readdir(base).catch(() => []),
      personalDir ? readdir(personalDir).catch(() => []) : [],
    ]);
    const names = [...project.sort(), ...personal.sort().map((name) => PERSONAL_GRAPH + name)];
    const found = await Promise.all(
      names.map(async (name) => {
        const graph = await dirOf(name)
          .then((dir) => openGraph(dir))
          .catch(() => undefined);
        return graph && summarize(name, graph);
      }),
    );
    const local = found.filter((summary) => summary !== undefined);
    // The account's other graphs follow, marked so the window knows they are not on this machine yet.
    const remote = (await keyedGraphs())
      .filter(({ name }) => !names.includes(name))
      .map(
        ({ name, rowCount, about }): GraphSummary => ({
          name,
          items: rowCount,
          backlog: 0,
          about,
          timeline: [],
          remote: true,
        }),
      );
    return [...local, ...remote];
  }

  return {
    list,

    read,

    /** The clone itself, for a reader that needs its rows and settings: the agents' graph tools. */
    open: async (name: string) => openGraph(await dirOf(name)),

    /** Set the line saying what the graph means, or clear it. It is written to the clone's graph.toml. */
    async about(name: string, text: string): Promise<GraphSummary> {
      const about = text.trim();
      if (/[\r\n]/.test(about) || about.length > ABOUT_MAX)
        throw new GraphError(`The line about a graph is one line of at most ${ABOUT_MAX} characters.`, 2);
      const graph = await openGraph(await dirOf(name));
      await graph.editConfig((config) => {
        config.about = about;
      });
      onChange(name);
      return summarize(name, graph);
    },

    /** Make an empty graph. A personal one lives in the user's folder, so no project watcher reports it. */
    async create(name: string, personal = false): Promise<GraphSummary> {
      const root = personal ? personalDir : base;
      if (!GRAPH_NAME.test(name))
        throw new GraphError("A graph name is lowercase letters, digits and hyphens, up to 40.", 2);
      if (!root) throw new GraphError("Personal graphs need the app's config folder.", 2);
      if (!personal) await ignoreGraphsDir(project.root);
      if (!(await initGraph(path.join(root, name), name)))
        throw new GraphError(`${name} is already a graph.`, 2);
      const ref = personal ? PERSONAL_GRAPH + name : name;
      onChange(ref);
      return summarize(ref, await openGraph(await dirOf(ref)));
    },

    /** Edit a row. Only the three fields the window offers pass through. */
    async update(name: string, id: string, patch: GraphPatch): Promise<GraphFile> {
      const graph = await openGraph(await dirOf(name));
      // An absent field must stay absent: the store reads a key set to undefined as "remove this column".
      const allowed = Object.entries(patch).filter(
        ([key, value]) => ["read", "cites", "related"].includes(key) && value !== undefined,
      );
      await graph.update(id, Object.fromEntries(allowed));
      return buildGraph(graph.config, graph.list());
    },

    /** Move a row between lists: Archive takes it out of the graph without deleting it. */
    async move(name: string, id: string, to: List): Promise<GraphFile> {
      if (!LISTS.includes(to)) throw new GraphError(`No list ${to}.`, 2);
      const graph = await openGraph(await dirOf(name));
      await graph.move(id, to);
      return buildGraph(graph.config, graph.list());
    },

    /** Delete a row's artefact file. A synced clone sends the deletion on its own, after the usual quiet time. */
    async detach(name: string, id: string): Promise<GraphFile> {
      const graph = await openGraph(await dirOf(name));
      await graph.removeArtefact(graph.resolve(id).id);
      return buildGraph(graph.config, graph.list());
    },

    /** The row's PDF in `.cache/pdfs/`, downloaded if the database has a newer copy. Its path in the project. */
    async pdf(name: string, id: string): Promise<string> {
      return path.relative(project.root, await pdfOfRow(await targetOf(name), id));
    },

    sync,

    /**
     * Add dropped files to a synced graph. Each goes up as a row known by its name, so a file dropped twice is
     * one row, then the clone pulls and the rows appear. A file that cannot go (too big, refused) is named, and
     * the others still go.
     */
    async addFiles(name: string, files: { name: string; bytes: Uint8Array<ArrayBuffer> }[]) {
      if (!(await isLinked(name)))
        throw new GraphError(`${name} has never synced. Push it first with \`lilac graph push\`.`);
      const target = await targetOf(name);
      const known = new Map(
        (await target.remote.listFiles(target.name)).files.map((file) => [file.path, file]),
      );
      const result = { added: 0, changed: 0, unchanged: 0, failed: [] as { name: string; error: string }[] };
      for (const file of files) {
        const filePath = path.basename(file.name);
        try {
          if (!file.bytes.length) throw new GraphError("It is empty.");
          if (file.bytes.length > MAX_FILE_BYTES) throw new GraphError("It is over 50 MB.");
          if (known.get(filePath)?.sha256 === sha(file.bytes)) {
            result.unchanged += 1;
            continue;
          }
          const done = await target.remote.putFile(target.name, {
            path: filePath,
            type: contentType(filePath),
            bytes: file.bytes,
          });
          result[done.created ? "added" : "changed"] += 1;
        } catch (error) {
          result.failed.push({
            name: file.name,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
      await sync(name);
      return result;
    },

    /** The file a row is, downloaded to `.cache/originals/`. Its path in the project. */
    async original(name: string, id: string): Promise<string> {
      const target = await targetOf(name);
      const { original } = (await openGraph(target.dir)).resolve(id);
      if (!original) throw new GraphError(`${id} is not a file.`, 4);
      const file = path.join(target.dir, ORIGINALS_DIR, id, path.basename(original.path));
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, await target.remote.getOriginal(target.name, id));
      return path.relative(project.root, file);
    },

    /**
     * Add a project PDF to a synced graph as a paper row: the PDF goes up with it, and so does its artefact when
     * one sits next to it (`x.html` beside `x.pdf`). The link is the arXiv id when the file is named like one.
     * A row's own PDF (in a clone's `.cache/pdfs/`) is that row already. With several synced graphs and none
     * named, it answers the names to choose from.
     */
    async addPdf(file: string, graph?: string): Promise<{ name: string; id: string } | { choose: string[] }> {
      const [dot, graphs, owner, cache, pdfs, rowFile] = path.normalize(file).split(path.sep);
      if (`${dot}/${graphs}` === GRAPHS_DIR && path.join(cache ?? "", pdfs ?? "") === PDFS_DIR && rowFile)
        return { name: owner, id: path.basename(rowFile, ".pdf") };
      let name = graph;
      if (!name) {
        const linked = [];
        for (const { name: each } of await list()) if (await isLinked(each)) linked.push(each);
        if (linked.length === 0)
          throw new GraphError("No synced Knowledge graph. Push one first with `lilac graph push`.");
        if (linked.length > 1) return { choose: linked };
        name = linked[0];
      }
      // Pushing is the user's first call, so only a clone that has synced before takes new rows.
      if (!(await isLinked(name)))
        throw new GraphError(`${name} has never synced. Push it first with \`lilac graph push\`.`);
      if (!/\.pdf$/i.test(file)) throw new GraphError(`${file} is not a PDF.`, 2);
      const target = await targetOf(name);

      const absolute = (await resolveInProject(project.root, file)).file;
      const bytes = new Uint8Array(await readFile(absolute));
      const arxiv = /^(\d{4}\.\d{4,5})(v\d+)?\.pdf$/i.exec(path.basename(file))?.[1];
      const clone = await openGraph(target.dir);
      const { item } = await clone.add({
        links: [arxiv ? `arxiv:${arxiv}` : `lilac:pdf/${sha(bytes).slice(0, 12)}`],
        kind: "paper",
        title: path.basename(file, path.extname(file)),
        from: "me",
      });
      const artefact = await readFile(absolute.replace(/\.pdf$/i, ".html"), "utf8").catch(() => undefined);
      if (artefact && !item.artefact) await clone.setArtefact(item.id, artefact);
      // The database needs the row before it takes the row's PDF.
      await pushGraph(target);
      if (!item.pdf) await pdfOfRow(target, item.id, bytes);
      return { name, id: item.id };
    },

    /** Bring every synced clone up to date, as the project opens, then link its papers that are not linked yet. */
    async syncAll() {
      for (const { name } of await list()) {
        await syncIfLinked(name).catch(onError);
        await linkUnlinked(name).catch(onError);
      }
    },

    /** Fires with the graph's name after any of its row files or graph.toml changes. */
    onChange(listener: (name: string) => void) {
      onChange = listener;
    },

    close() {
      for (const timer of [...changeTimers.values(), ...syncTimers.values()]) clearTimeout(timer);
    },
  };
}

const count = (rows: Item[], list: List) => rows.filter((row) => row.list === list).length;

const summarize = (name: string, graph: Graph): GraphSummary => {
  const rows = graph.list();
  const added = rows.filter((row) => row.list === "items").map((row) => row.added);
  return {
    name,
    items: count(rows, "items"),
    backlog: count(rows, "backlog"),
    about: graph.config.about,
    newest: added.sort().at(-1),
    timeline: timelineOf(added),
  };
};

/** Rows per equal span from the oldest date to the newest. Rows added on one day all fall in the first span. */
export function timelineOf(dates: string[]): number[] {
  if (dates.length === 0) return [];
  const times = dates.map((date) => Date.parse(date));
  const oldest = Math.min(...times);
  const span = Math.max(...times) - oldest;
  const bins = new Array<number>(GRAPH_TIMELINE_BINS).fill(0);
  for (const time of times)
    bins[
      span === 0
        ? 0
        : Math.min(GRAPH_TIMELINE_BINS - 1, Math.floor(((time - oldest) / span) * GRAPH_TIMELINE_BINS))
    ]++;
  return bins;
}
