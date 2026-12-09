import { createHash } from "node:crypto";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { type Project, resolveInProject } from "../project.js";
import type { PdfConversion } from "../protocol.js";
import { ApiError, type ControlPlane } from "../remote/api.js";

/**
 * A project PDF converted to an artefact by the platform's converter (`/v1/conversions`), outside any graph.
 * The artefact is saved next to the PDF (`papers/x.pdf` gives `papers/x.html`). The job's id is the PDF's
 * sha256, so the core keeps no state: asking again finds the same job.
 */

export type ConversionAccount = () => Promise<
  { remote: Pick<ControlPlane, "convertPdf" | "getConversion" | "getConversionArtefact"> } | undefined
>;

// A file named like an arXiv id (`2006.11239v2.pdf`) converts from arXiv's own HTML, free.
const ARXIV_NAME = /^(\d{4}\.\d{4,5})(v\d+)?\.pdf$/i;

export function openPdfConversions(project: Pick<Project, "root">, account: ConversionAccount) {
  /** The PDF's place on disk and where its artefact goes; a path outside the project or not a PDF is refused. */
  async function locate(pdf: string) {
    if (!/\.pdf$/i.test(pdf)) throw new Error(`${pdf} is not a PDF.`);
    const { file } = await resolveInProject(project.root, pdf);
    const artefact = pdf.replace(/\.pdf$/i, ".html");
    const saved = Boolean(await stat(path.join(project.root, artefact)).catch(() => false));
    return { file, artefact, saved };
  }

  async function signedIn() {
    const signed = await account();
    if (!signed) throw new Error("Not signed in. Run `lilac login`.");
    return signed.remote;
  }

  /** Brings a ready artefact down next to the PDF; otherwise answers the job's state. */
  async function settle(
    remote: Awaited<ReturnType<typeof signedIn>>,
    id: string,
    artefact: string,
    state: PdfConversion,
  ): Promise<PdfConversion> {
    if (state.state !== "ready") return state;
    await writeFile(path.join(project.root, artefact), await remote.getConversionArtefact(id));
    return { state: "ready", artefact };
  }

  return {
    /** Queue the PDF's conversion, or answer its artefact when it already has one. */
    async convert(pdf: string): Promise<PdfConversion> {
      const { file, artefact, saved } = await locate(pdf);
      if (saved) return { state: "ready", artefact };
      const remote = await signedIn();
      const bytes = new Uint8Array(await readFile(file));
      const name = path.basename(pdf);
      const job = await remote.convertPdf(bytes, {
        title: path.basename(name, path.extname(name)),
        arxiv: ARXIV_NAME.exec(name)?.[1],
      });
      const { id, ...state } = job;
      return settle(remote, id, artefact, state);
    },

    /**
     * Where the PDF's conversion stands, quietly: signed out or never converted answers no state, so a viewer
     * can ask as it opens. Once ready, the artefact comes down next to the PDF.
     */
    async conversion(pdf: string): Promise<PdfConversion> {
      const { file, artefact, saved } = await locate(pdf);
      if (saved) return { state: "ready", artefact };
      const remote = (await account())?.remote;
      if (!remote) return {};
      const id = createHash("sha256")
        .update(await readFile(file))
        .digest("hex");
      const state = await remote.getConversion(id).catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 404) return undefined;
        throw error;
      });
      return state ? settle(remote, id, artefact, state) : {};
    },
  };
}
