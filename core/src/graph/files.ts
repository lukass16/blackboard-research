import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  type AnnotationItem,
  mergeMarks,
  readAnnotationItems,
  stripAnnotations,
  writeAnnotations,
} from "@lilac/artefact-viewer";
import { ApiError, type ControlPlane } from "../remote/api.js";
import type { GraphRow } from "../remote/wire.js";
import { ARTEFACTS_DIR, GraphError } from "./store.js";

/**
 * The files of graph rows in sync: each row's HTML artefact, and its source PDF. Like the rows, the database is
 * the truth. A write names the version it read (`If-Match`), so two writers never overwrite each other. The row
 * says when a file moved: the server puts `artefact: {sha256, bytes}` and `pdf: {sha256, bytes, from}` in the
 * row's frontmatter, so a pull learns of a new file from the row alone.
 */

export type FileRemote = Pick<
  ControlPlane,
  | "getArtefact"
  | "putArtefact"
  | "deleteArtefact"
  | "getPdfLink"
  | "putPdf"
  | "download"
  | "putFile"
  | "getOriginal"
  | "listFiles"
>;

/**
 * What the database held for one artefact at the last agreement: its hash, and its marks. The hash says
 * whether the file moved. The marks are the common ancestor when both sides changed them.
 */
export type ArtefactBase = { sha: string; marks: AnnotationItem[] };

/** Where downloaded PDFs are kept. They are regenerated from the database, so `.cache/`. */
export const PDFS_DIR = path.join(".cache", "pdfs");

export const sha = (text: string | Uint8Array) => createHash("sha256").update(text).digest("hex");

const artefactFile = (dir: string, id: string) => path.join(dir, ARTEFACTS_DIR, `${id}.html`);
const readText = (file: string) => readFile(file, "utf8").catch(() => undefined);

/** The hash of a file the row's column says the database holds, if any. */
export function columnSha(columns: Record<string, unknown>, file: "artefact" | "pdf") {
  const column = columns[file];
  const hash =
    typeof column === "object" && column !== null ? (column as { sha256?: unknown }).sha256 : undefined;
  return typeof hash === "string" ? hash : undefined;
}

/** What a pull does with a row's artefact, given the database's hash, the local file and the last agreement. */
export type ArtefactPlan = "same" | "skip" | "take" | "merge";

/**
 * `same`: this file is the database's. `skip`: the database has not moved since the last agreement, so any
 * local edit waits for `push`. `take`: only the database changed it (or there is no local file), so replace.
 * `merge`: both changed it, so the database's body wins and the marks of both are kept.
 */
export function planArtefactPull(
  theirs: string,
  mine: string | undefined,
  base: string | undefined,
): ArtefactPlan {
  if (mine === theirs) return "same";
  if (base === theirs) return "skip";
  return mine === undefined || mine === base ? "take" : "merge";
}

/**
 * Bring the artefacts of `remoteShas` (row id to the database's hash) up to date. `bases` is updated in place,
 * and one line per change is added to `lines`. A local body edit the database's body replaces is kept aside
 * through `keep`; marks never are, since they are merged.
 */
export async function pullArtefacts(
  { dir, name, remote }: { dir: string; name: string; remote: Pick<FileRemote, "getArtefact"> },
  remoteShas: Map<string, string>,
  bases: Record<string, ArtefactBase>,
  keep: (name: string, text: string) => Promise<string>,
  lines: string[],
) {
  for (const [id, announced] of remoteShas) {
    const file = artefactFile(dir, id);
    const local = await readText(file);
    const before = planArtefactPull(announced, local === undefined ? undefined : sha(local), bases[id]?.sha);
    if (before === "skip") continue;
    if (before === "same") {
      bases[id] = { sha: announced, marks: readAnnotationItems(local as string) };
      continue;
    }

    const body = await remote.getArtefact(name, id);
    // The file may have moved again since the row was pulled. The body in hand is what the database holds.
    const theirs = sha(body);
    const dbMarks = readAnnotationItems(body);
    const plan = planArtefactPull(theirs, local === undefined ? undefined : sha(local), bases[id]?.sha);
    if (plan === "take" || plan === "merge") await mkdir(path.dirname(file), { recursive: true });
    if (plan === "take") {
      await writeFile(file, body);
      lines.push(`${local === undefined ? "added" : "updated"} ${ARTEFACTS_DIR}/${id}.html`);
    } else if (plan === "merge") {
      // Theirs is the database: where both sides edited a mark, the database's edit stands.
      const merged = mergeMarks(bases[id]?.marks ?? [], readAnnotationItems(local as string), dbMarks);
      const bodyChanged = stripAnnotations(local as string) !== stripAnnotations(body);
      if (bodyChanged) await keep(`${id}.html`, local as string);
      const same = JSON.stringify(merged) === JSON.stringify(dbMarks);
      await writeFile(file, same ? body : writeAnnotations(body, merged));
      lines.push(
        `merged ${ARTEFACTS_DIR}/${id}.html: the database's text${bodyChanged ? " (yours is kept aside)" : ""}, the marks of both`,
      );
    }
    bases[id] = { sha: theirs, marks: dbMarks };
  }
}

/** The artefact files `push` sends: a row's file that is not the one the database holds, or that it has none of. */
export async function planArtefactPush(
  dir: string,
  rowIds: Set<string>,
  bases: Record<string, ArtefactBase>,
) {
  const names = await readdir(path.join(dir, ARTEFACTS_DIR)).catch(() => []);
  const found: { id: string; html: string }[] = [];
  for (const file of names.sort()) {
    const id = path.basename(file, ".html");
    // A file with no row has nowhere to go: the database's files belong to rows.
    if (!file.endsWith(".html") || !rowIds.has(id)) continue;
    const html = await readFile(path.join(dir, ARTEFACTS_DIR, file), "utf8");
    if (sha(html) !== bases[id]?.sha) found.push({ id, html });
  }
  return found;
}

/**
 * Send changed artefacts, naming the version each one built on. A file the database changed meanwhile is a 412
 * (`changed`), which the caller answers by pulling, and so merging, then pushing again. The state is saved after
 * each file through `saved`, so a failure part way sends only the rest next time.
 */
export async function pushArtefacts(
  { name, remote }: { name: string; remote: Pick<FileRemote, "putArtefact"> },
  files: { id: string; html: string }[],
  bases: Record<string, ArtefactBase>,
  saved: () => Promise<void>,
) {
  for (const { id, html } of files) {
    const written = await remote.putArtefact(name, id, html, bases[id]?.sha ?? "none");
    bases[id] = { sha: written.sha256, marks: readAnnotationItems(html) };
    await saved();
  }
}

/**
 * The artefacts this clone removed (`lilac graph detach`, or the file deleted by hand): a row still here whose
 * last agreed artefact has no file. The database holds them until `push` says so.
 */
export async function planArtefactDeletes(
  dir: string,
  rowIds: Set<string>,
  bases: Record<string, ArtefactBase>,
) {
  const gone: string[] = [];
  for (const id of Object.keys(bases).sort())
    if (rowIds.has(id) && (await readText(artefactFile(dir, id))) === undefined) gone.push(id);
  return gone;
}

/** Remove each artefact from the database, naming the version removed. Like `pushArtefacts`, state is saved per file. */
export async function deleteArtefacts(
  { name, remote }: { name: string; remote: Pick<FileRemote, "deleteArtefact"> },
  ids: string[],
  bases: Record<string, ArtefactBase>,
  saved: () => Promise<void>,
) {
  for (const id of ids) {
    await remote.deleteArtefact(name, id, bases[id].sha).catch((error) => {
      // Already gone from the database is the outcome we wanted.
      if (!(error instanceof ApiError && error.status === 404)) throw error;
    });
    delete bases[id];
    await saved();
  }
}

/**
 * Rows the database just sent without an artefact that this clone had agreed on lost it there, so the local
 * file goes too. A file edited since the agreement stays, and the next push puts it back.
 */
export async function removeDeletedArtefacts(
  dir: string,
  pulled: GraphRow[],
  bases: Record<string, ArtefactBase>,
  lines: string[],
) {
  for (const { id, columns } of pulled) {
    if (!bases[id] || columnSha(columns, "artefact")) continue;
    const file = artefactFile(dir, id);
    const local = await readText(file);
    if (local !== undefined && sha(local) === bases[id].sha) {
      await rm(file);
      lines.push(`removed ${ARTEFACTS_DIR}/${id}.html`);
    }
    delete bases[id];
  }
}

/** The 412 a stale file write answers with. */
export const isFileChanged = (error: unknown) =>
  error instanceof ApiError && error.status === 412 && error.code === "changed";

/**
 * The row's PDF on disk, downloaded when the database holds a newer one than the copy in `.cache/pdfs/`. A PDF
 * is opened often and rarely changes, so a pull never fetches it: this is the only way a PDF comes down.
 */
export async function openPdf(
  { dir, name, remote }: { dir: string; name: string; remote: Pick<FileRemote, "getPdfLink" | "download"> },
  id: string,
  bases: Record<string, string>,
) {
  const link = await remote.getPdfLink(name, id).catch((error) => {
    if (error instanceof ApiError && error.status === 404)
      throw new GraphError(
        `${id} has no PDF in the database. \`lilac graph pdf ${id} <file.pdf>\` adds one.`,
        4,
      );
    throw error;
  });
  const file = path.join(dir, PDFS_DIR, `${id}.pdf`);
  const have = await readFile(file).catch(() => undefined);
  if (have && sha(have) === link.sha256) {
    bases[id] = link.sha256;
    return file;
  }
  const bytes = await remote.download(link.url);
  if (sha(bytes) !== link.sha256) throw new GraphError(`The PDF for ${id} did not arrive whole. Try again.`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, bytes);
  bases[id] = link.sha256;
  return file;
}

/**
 * Put a PDF on a row, if the row's PDF is still the one this clone last saw (`bases`), else a 412. The copy
 * goes in `.cache/pdfs/` too, so opening it next does not download it again.
 */
export async function uploadPdf(
  { dir, name, remote }: { dir: string; name: string; remote: Pick<FileRemote, "putPdf"> },
  id: string,
  bytes: Uint8Array<ArrayBuffer>,
  bases: Record<string, string>,
) {
  const written = await remote.putPdf(name, id, bytes, bases[id] ?? "none");
  const file = path.join(dir, PDFS_DIR, `${id}.pdf`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, bytes);
  bases[id] = written.sha256;
  return file;
}

/** Row ids with an artefact column, from the rows on disk and the rows just pulled (which take precedence). */
export function artefactShas(local: { id: string; columns: Record<string, unknown> }[], pulled: GraphRow[]) {
  const shas = new Map<string, string>();
  for (const row of local) {
    const hash = columnSha(row.columns, "artefact");
    if (hash) shas.set(row.id, hash);
  }
  for (const row of pulled) {
    const hash = columnSha(row.columns, "artefact");
    if (hash) shas.set(row.id, hash);
    else shas.delete(row.id);
  }
  return shas;
}
