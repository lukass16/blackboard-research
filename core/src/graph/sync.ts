import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { splitFrontmatter } from "../frontmatter.js";
import { ApiError, type ControlPlane } from "../remote/api.js";
import type { GraphPull, GraphRow } from "../remote/wire.js";
import {
  type ArtefactBase,
  artefactShas,
  deleteArtefacts,
  type FileRemote,
  isFileChanged,
  openPdf,
  planArtefactDeletes,
  planArtefactPush,
  pullArtefacts,
  pushArtefacts,
  removeDeletedArtefacts,
  sha,
  uploadPdf,
} from "./files.js";
import { canonicalRef } from "./refs.js";
import { GRAPH_FILE, GraphError, initGraph, openGraph } from "./store.js";
import { type Item, LISTS, type List } from "./types.js";

/**
 * Sync a clone with the database. The database is the truth and a clone is a working copy, so the rule is
 * git's: `push` pulls first, and the database wins a row both sides changed (the local text is kept in
 * `.cache/conflicts/`). `.sync.json` records what this clone last agreed with the database: the graph rev
 * of the last pull and one hash per row. A row differs from the database side when its hash moved. Artefact
 * files follow the same rule (see `files.ts`), except that the marks of both sides are merged onto the winner.
 * Only `clone`, `pull` and `push` touch the network.
 */

export type GraphRemote = Pick<ControlPlane, "pullGraph" | "pushGraph"> & FileRemote;

/** A row file as it sits on disk: the list is its folder, `text` is the file byte for byte. */
export type LocalRow = { id: string; list: List; text: string };

/** `.sync.json`. `rows` and `config` hold hashes of what the database had at the last agreement. */
export type SyncState = {
  server: string;
  graph: string;
  rev: number;
  config?: string;
  rows: Record<string, string>;
  artefacts: Record<string, ArtefactBase>; // per row with an artefact: the database's hash and marks
  pdfs: Record<string, string>; // per row whose PDF this clone has seen: its hash
};

/** What one remote row does to this clone when pulled. */
export type PullStep =
  | { action: "same" | "added" | "updated" | "restored"; row: GraphRow }
  | { action: "conflict"; row: GraphRow; local: LocalRow } // the database wins, the local text is kept aside
  | { action: "fold"; row: GraphRow; local: LocalRow }; // an unsynced local row is the same item

const STATE_FILE = ".sync.json";
const CONFLICTS = path.join(".cache", "conflicts");

/** The server's limit on a push is 200 rows, and a graph name must match this. */
const PUSH_BATCH = 200;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** A row's identity for change detection. The list counts, because moving a row changes no text. */
export const rowHash = (list: string, text: string) => sha(`${list}\0${text}`);

/** The frontmatter as JSON: the `columns` the server keeps for the site. Unknown keys come along. */
function columnsOf(row: LocalRow): Record<string, unknown> {
  const { frontmatter } = splitFrontmatter(row.text);
  try {
    const parsed = parseYaml(frontmatter.replace(/^---\n/, "").replace(/\n---\n?$/, ""));
    return typeof parsed === "object" && parsed !== null ? parsed : {};
  } catch (error) {
    throw new GraphError(`${row.list}/${row.id}.md: ${error instanceof Error ? error.message : error}`);
  }
}

/** A row's columns, or none when its frontmatter does not parse. `push` is where that is reported. */
function columnsOrEmpty(row: LocalRow) {
  try {
    return columnsOf(row);
  } catch {
    return {};
  }
}

const refsOf = (row: LocalRow) =>
  [columnsOf(row).links ?? []].flat(2).map((link) => canonicalRef(String(link)));

/**
 * What a pull does with `remote`, the database's rows, given the rows on disk and `base`, the row hashes
 * at the last agreement. Pure. A row the database changed and the clone did not is replaced, one the
 * clone changed alone is left for `push`, and one changed on both sides is a conflict the database wins.
 */
export function planPull(local: LocalRow[], base: Record<string, string>, remote: GraphRow[]): PullStep[] {
  const byId = new Map(local.map((row) => [row.id, row]));
  // Rows that never reached the database. They may be the same item a writer already sent.
  const unsynced = local.filter((row) => base[row.id] === undefined);
  const folded = new Set<string>();
  const steps: PullStep[] = [];

  for (const row of remote) {
    const mine = byId.get(row.id);
    const theirs = rowHash(row.list, row.content);
    const known = base[row.id];
    if (mine && rowHash(mine.list, mine.text) === theirs) {
      steps.push({ action: "same", row });
    } else if (known === undefined) {
      const remoteRefs = new Set(refsOf({ id: row.id, list: row.list as List, text: row.content }));
      const twin = unsynced.find(
        (candidate) => !folded.has(candidate.id) && refsOf(candidate).some((ref) => remoteRefs.has(ref)),
      );
      if (twin) {
        folded.add(twin.id);
        steps.push({ action: "fold", row, local: twin });
      } else if (mine) steps.push({ action: "conflict", row, local: mine });
      else steps.push({ action: "added", row });
    } else if (!mine) steps.push({ action: "restored", row });
    else if (rowHash(mine.list, mine.text) === known) steps.push({ action: "updated", row });
    else if (theirs !== known) steps.push({ action: "conflict", row, local: mine });
    // Otherwise only the clone changed it, and `push` sends it.
  }
  return steps;
}

/** The rows `push` sends: new on disk, or changed since the last agreement. */
export const planPush = (local: LocalRow[], base: Record<string, string>) =>
  local.filter((row) => rowHash(row.list, row.text) !== base[row.id]);

async function readState(dir: string): Promise<SyncState | undefined> {
  return JSON.parse(await readFile(path.join(dir, STATE_FILE), "utf8").catch(() => "null")) ?? undefined;
}

const writeState = (dir: string, state: SyncState) =>
  writeFile(path.join(dir, STATE_FILE), `${JSON.stringify(state, null, 2)}\n`);

async function readRows(dir: string): Promise<LocalRow[]> {
  const rows = new Map<string, LocalRow>();
  for (const list of LISTS) {
    const files = (await readdir(path.join(dir, list)).catch(() => [])).filter((file) =>
      file.endsWith(".md"),
    );
    for (const file of files.sort()) {
      const id = file.slice(0, -3);
      const clash = rows.get(id);
      if (clash) throw new GraphError(`${id} is in both ${clash.list}/ and ${list}/. Rename one.`);
      rows.set(id, { id, list, text: await readFile(path.join(dir, list, file), "utf8") });
    }
  }
  return [...rows.values()];
}

function assertSyncable(name: string, remote: GraphRow[] = []) {
  if (!NAME.test(name))
    throw new GraphError(
      `${name} is not a name the database accepts: letters, digits, . _ - and up to 64.`,
      2,
    );
  // A list becomes a folder name, so a server answer is checked before it is used as one.
  for (const row of remote)
    if (!LISTS.includes(row.list as List))
      throw new GraphError(`The server sent ${row.id} in list ${row.list}.`);
}

/** Put a row file where its list says, and remove the copy a list change leaves in another folder. */
async function writeRow(dir: string, row: GraphRow) {
  await Promise.all(
    LISTS.filter((list) => list !== row.list).map((list) =>
      rm(path.join(dir, list, `${row.id}.md`), { force: true }),
    ),
  );
  await mkdir(path.join(dir, row.list), { recursive: true });
  await writeFile(path.join(dir, row.list, `${row.id}.md`), row.content);
}

/** Keep text the database is about to replace. The name carries a hash, so two conflicts never overwrite. */
async function keepConflict(dir: string, name: string, text: string) {
  const { name: stem, ext } = path.parse(name);
  const file = path.join(CONFLICTS, `${stem}.${sha(text).slice(0, 8)}${ext}`);
  await mkdir(path.join(dir, CONFLICTS), { recursive: true });
  await writeFile(path.join(dir, file), text);
  return file;
}

/** Apply the database's answer to the folder and record the agreement. Returns what changed, one line each. */
async function applyPull(
  { dir, name, remote }: Target,
  state: SyncState,
  pulled: GraphPull,
  local: LocalRow[],
): Promise<string[]> {
  const lines: string[] = [];
  const steps = planPull(local, state.rows, pulled.rows);
  const folds = steps.filter((step) => step.action === "fold");
  // A folded row's fields are read before its file can be replaced by the database's row.
  const drafts = new Map<string, Item>();
  if (folds.length) {
    const before = await openGraph(dir);
    for (const { local: mine } of folds) drafts.set(mine.id, before.resolve(mine.id));
  }

  for (const step of steps) {
    state.rows[step.row.id] = rowHash(step.row.list, step.row.content);
    if (step.action === "same") continue;
    if (step.action === "conflict") {
      const kept = await keepConflict(dir, `${step.row.id}.md`, step.local.text);
      lines.push(`conflict ${step.row.id}: the database wins, your text is in ${kept}`);
    } else if (step.action === "fold") {
      if (step.local.id !== step.row.id) await rm(path.join(dir, step.local.list, `${step.local.id}.md`));
      lines.push(`folded ${step.local.id} into ${step.row.id}`);
    } else lines.push(`${step.action} ${step.row.id}`);
    await writeRow(dir, step.row);
  }

  if (folds.length) {
    // The local fields go onto the database's row. The links of both stay, since links are identity.
    const after = await openGraph(dir);
    for (const { row, local: mine } of folds) {
      const item = drafts.get(mine.id) as Item;
      // The database's abstract stays: it is the paper's, so it is not a local field to carry over.
      const { id: _id, list: _list, body: _body, abstract: _abstract, ...fields } = item;
      const links = [...new Set([...(after.get(row.id)?.links ?? []), ...item.links])];
      await after.upsert({ ...fields, links });
    }
  }

  await applyConfig(dir, state, pulled.config, lines);

  // The files the rows announce. A local row's own column counts too, so a clone made before files existed
  // catches up. A row that fails to parse here has no column to read; `push` reports it.
  const announced = artefactShas(
    local.map((row) => ({ id: row.id, columns: columnsOrEmpty(row) })),
    pulled.rows,
  );
  await pullArtefacts(
    { dir, name, remote },
    announced,
    state.artefacts,
    (file, text) => keepConflict(dir, file, text),
    lines,
  );
  await removeDeletedArtefacts(dir, pulled.rows, state.artefacts, lines);

  state.rev = pulled.rev;
  await writeState(dir, state);
  return lines;
}

/** graph.toml follows the same rule as a row: replaced when only the database changed it, else it wins. */
async function applyConfig(dir: string, state: SyncState, remote: string, lines: string[]) {
  const file = path.join(dir, GRAPH_FILE);
  const mine = await readFile(file, "utf8");
  if (!remote) return;
  if (remote === mine) state.config = sha(remote);
  else if (sha(remote) === state.config)
    return; // only the clone changed it
  else {
    if (sha(mine) !== state.config) {
      const kept = await keepConflict(dir, GRAPH_FILE, mine);
      lines.push(`conflict ${GRAPH_FILE}: the database wins, your text is in ${kept}`);
    } else lines.push(`updated ${GRAPH_FILE}`);
    await writeFile(file, remote);
    state.config = sha(remote);
  }
}

/** The state to start from: this clone's own, after a check that it belongs to this graph and server. */
async function loadState(dir: string, server: string, graph: string): Promise<SyncState> {
  // A state written before files existed has neither list.
  const state: SyncState = {
    artefacts: {},
    pdfs: {},
    ...((await readState(dir)) ?? { server, graph, rev: 0, rows: {} }),
  };
  if (state.server !== server || state.graph !== graph)
    throw new GraphError(
      `${dir} is synced with ${state.graph} on ${state.server}, not ${graph} on ${server}.`,
    );
  return state;
}

const summary = (lines: string[], name: string, rev: number) =>
  [...lines, lines.length ? `${name} is at rev ${rev}` : `${name} is up to date at rev ${rev}`].join("\n");

type Target = { dir: string; name: string; server: string; remote: GraphRemote };

/**
 * Bring the clone up to date. `isNew` says a graph the database lacks is not an error: that is the first
 * push. A row the clone deleted comes back, which takes a full pull when the delta does not hold it.
 */
async function pull(target: Target, isNew = false) {
  const { dir, name, server, remote } = target;
  assertSyncable(name);
  const state = await loadState(dir, server, name);
  const local = await readRows(dir);
  let pulled: GraphPull;
  try {
    pulled = await remote.pullGraph(name, state.rev);
    const have = new Set([...local.map((row) => row.id), ...pulled.rows.map((row) => row.id)]);
    if (Object.keys(state.rows).some((id) => !have.has(id))) pulled = await remote.pullGraph(name, 0);
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404 && state.rev === 0)) throw error;
    if (isNew) return { state, lines: [] };
    throw new GraphError(`No graph ${name} on ${server}. \`lilac graph push\` from a clone creates it.`, 4);
  }
  assertSyncable(name, pulled.rows);
  const lines = await applyPull(target, state, pulled, local);
  return { state, lines };
}

export async function pullGraph(target: Target): Promise<string> {
  const { state, lines } = await pull(target);
  return summary(lines, target.name, state.rev);
}

/**
 * Pull, then send the rows that changed. A stale `baseRev` (409) means another writer got in first, so pull
 * again and retry once. Rows go in batches of 200, each push's rev the next `baseRev`, and the state is
 * saved after each so a failure part way sends only the rest next time.
 */
export async function pushGraph(target: Target): Promise<string> {
  const { dir, name, remote } = target;
  for (let retried = false; ; retried = true) {
    const { state, lines } = await pull(target, true);
    const config = await readFile(path.join(dir, GRAPH_FILE), "utf8");
    const local = await readRows(dir);
    const rows = planPush(local, state.rows);
    const rowIds = new Set(local.map((row) => row.id));
    const artefacts = await planArtefactPush(dir, rowIds, state.artefacts);
    const detached = await planArtefactDeletes(dir, rowIds, state.artefacts);
    const configChanged = sha(config) !== state.config;
    if (!rows.length && !artefacts.length && !detached.length && !configChanged)
      return summary(lines, name, state.rev);

    try {
      for (let at = 0; rows.length ? at < rows.length : at === 0 && configChanged; at += PUSH_BATCH) {
        const batch = rows.slice(at, at + PUSH_BATCH);
        const { rev } = await remote.pushGraph(name, {
          baseRev: state.rev,
          config,
          rows: batch.map((row) => ({
            id: row.id,
            list: row.list,
            content: row.text,
            columns: columnsOf(row),
          })),
        });
        state.rev = rev;
        state.config = sha(config);
        for (const row of batch) state.rows[row.id] = rowHash(row.list, row.text);
        await writeState(dir, state);
      }
      // Files go after their rows, which the database must have first. A file that moved meanwhile is a 412.
      await pushArtefacts({ name, remote }, artefacts, state.artefacts, () => writeState(dir, state));
      await deleteArtefacts({ name, remote }, detached, state.artefacts, () => writeState(dir, state));
    } catch (error) {
      if ((error instanceof ApiError && error.code === "stale") || isFileChanged(error)) {
        if (!retried) continue;
      }
      throw error;
    }
    // The database notes each file in its row, so the rows it just changed come back before we are done.
    const settled = artefacts.length || detached.length ? await pull(target) : undefined;
    const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
    const sent = [
      count(rows.length, "row"),
      ...(artefacts.length ? [count(artefacts.length, "artefact")] : []),
    ];
    const removed = detached.length ? `, removed ${count(detached.length, "artefact")}` : "";
    return [
      ...lines,
      `pushed ${sent.join(" and ")} to ${name}${removed}, now at rev ${settled?.state.rev ?? state.rev}`,
      ...(settled?.lines ?? []),
    ].join("\n");
  }
}

/** Make a clone of a graph the database has, in `dir`. */
export async function cloneGraph({ dir, name, server, remote }: Target): Promise<string> {
  assertSyncable(name);
  if (await readFile(path.join(dir, GRAPH_FILE)).catch(() => undefined))
    throw new GraphError(`${dir} is already a graph. Run \`lilac graph pull\` there.`);
  const pulled = await remote.pullGraph(name, 0).catch((error) => {
    if (error instanceof ApiError && error.status === 404)
      throw new GraphError(`No graph ${name} on ${server}.`, 4);
    throw error;
  });
  assertSyncable(name, pulled.rows);
  await initGraph(dir, name);
  // The database's graph.toml replaces the default one, so the first pull has nothing to disagree with.
  if (pulled.config) await writeFile(path.join(dir, GRAPH_FILE), pulled.config);
  const state: SyncState = {
    server,
    graph: name,
    rev: 0,
    config: pulled.config && sha(pulled.config),
    rows: {},
    artefacts: {},
    pdfs: {},
  };
  await applyPull({ dir, name, server, remote }, state, pulled, []);
  return `Cloned ${name} at rev ${pulled.rev}: ${pulled.rows.length} ${pulled.rows.length === 1 ? "row" : "rows"}`;
}

/**
 * The row's PDF as a file in `.cache/pdfs/`, downloaded if the database's copy is newer. With `upload` (the
 * bytes of a PDF) it puts that PDF on the row instead, which fails if the database's PDF is one this clone has
 * not seen. A PDF never comes down in a pull: it is fetched when someone opens it.
 */
export async function pdfOfRow(
  target: Target,
  id: string,
  upload?: Uint8Array<ArrayBuffer>,
): Promise<string> {
  const { dir, name, server } = target;
  const state = await loadState(dir, server, name);
  const file = upload
    ? await uploadPdf(target, id, upload, state.pdfs)
    : await openPdf(target, id, state.pdfs);
  await writeState(dir, state);
  // The database notes the PDF in the row, so the row it changed comes back.
  if (upload) await pull(target);
  return file;
}
