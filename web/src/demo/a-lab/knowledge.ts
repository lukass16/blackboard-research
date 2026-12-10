/**
 * The lab's library: real papers around A-Lab and the claims cut from them. Rows follow the lilac-platform
 * graph rows (`kind`, `title`, `paper`, `excerpt`, and the claim links `support`, `conflict`, `qualify`,
 * `depend`), so a later version can read them with `graphs/read`. Demo-only fields sit under `meta`.
 * Every excerpt is copied from the paper's open text at `url`.
 */

export type Method = "xrd" | "novelty" | "stability" | "planning" | "leakage";

export type PaperRow = {
  id: string;
  kind: "paper";
  title: string;
  url: string;
  authors: string;
  venue: string;
  year: number;
  tags: string[];
  meta: { short: string; arrives?: "alab" | "correction" };
};

export type ClaimRow = {
  id: string;
  kind: "claim";
  title: string;
  paper: string;
  excerpt: string;
  tags: string[];
  support: string[];
  conflict: string[];
  qualify: string[];
  depend: string[];
  from: "paper" | "lab";
  meta: { method: Method; role?: "hypothesis" | "objection"; arrives?: "alab" | "correction" };
};

export type Row = PaperRow | ClaimRow;

export const LINK_KINDS = ["support", "conflict", "qualify", "depend"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

const paper = (row: Omit<PaperRow, "kind" | "tags"> & { tags?: string[] }): PaperRow => ({
  kind: "paper",
  tags: [],
  ...row,
});

const claim = (
  row: Pick<ClaimRow, "id" | "title" | "paper" | "excerpt" | "meta"> & Partial<ClaimRow>,
): ClaimRow => ({
  kind: "claim",
  tags: [],
  support: [],
  conflict: [],
  qualify: [],
  depend: [],
  from: "paper",
  ...row,
});

export const PAPERS: PaperRow[] = [
  paper({
    id: "p-alab",
    title: "An autonomous laboratory for the accelerated synthesis of novel materials",
    url: "https://doi.org/10.1038/s41586-023-06734-w",
    authors: "Szymanski et al.",
    venue: "Nature",
    year: 2023,
    meta: { short: "A-Lab", arrives: "alab" },
  }),
  paper({
    id: "p-prx",
    title: "Challenges in High-Throughput Inorganic Materials Prediction and Autonomous Synthesis",
    url: "https://doi.org/10.1103/PRXEnergy.3.011002",
    authors: "Leeman, Liu, Stiles, Lee, Bhatt, Schoop, Palgrave",
    venue: "PRX Energy",
    year: 2024,
    meta: { short: "PRX Energy critique" },
  }),
  paper({
    id: "p-correction",
    title: "Author Correction: An autonomous laboratory for the accelerated synthesis of inorganic materials",
    url: "https://doi.org/10.1038/s41586-025-09992-y",
    authors: "Szymanski et al.",
    venue: "Nature",
    year: 2026,
    meta: { short: "A-Lab correction", arrives: "correction" },
  }),
  paper({
    id: "p-gnome",
    title: "Scaling deep learning for materials discovery",
    url: "https://doi.org/10.1038/s41586-023-06735-9",
    authors: "Merchant et al.",
    venue: "Nature",
    year: 2023,
    meta: { short: "GNoME" },
  }),
  paper({
    id: "p-cheetham",
    title:
      "Artificial Intelligence Driving Materials Discovery? Perspective on the Article: Scaling Deep Learning for Materials Discovery",
    url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC11044265/",
    authors: "Cheetham, Seshadri",
    venue: "Chem. Mater.",
    year: 2024,
    meta: { short: "Cheetham and Seshadri" },
  }),
  paper({
    id: "p-xrdaa",
    title:
      "A probabilistic deep learning approach to automate the interpretation of multi-phase diffraction spectra",
    url: "https://doi.org/10.1021/acs.chemmater.1c01071",
    authors: "Szymanski, Bartel, Zeng, Tu, Ceder",
    venue: "Chem. Mater.",
    year: 2021,
    meta: { short: "XRD-AutoAnalyzer" },
  }),
  paper({
    id: "p-arrows",
    title: "Autonomous and dynamic precursor selection for solid-state materials synthesis",
    url: "https://doi.org/10.1038/s41467-023-42329-9",
    authors: "Szymanski, Nevatia, Bartel, Zeng, Ceder",
    venue: "Nat. Commun.",
    year: 2023,
    meta: { short: "ARROWS3" },
  }),
  paper({
    id: "p-dara",
    title:
      "Dara: Automated Multiple-Hypothesis Phase Identification and Refinement from Powder X-ray Diffraction",
    url: "https://arxiv.org/abs/2510.19667",
    authors: "Fei et al.",
    venue: "Chem. Mater.",
    year: 2026,
    meta: { short: "Dara" },
  }),
  paper({
    id: "p-leakage",
    title: "Leakage and the reproducibility crisis in machine-learning-based science",
    url: "https://doi.org/10.1016/j.patter.2023.100804",
    authors: "Kapoor, Narayanan",
    venue: "Patterns",
    year: 2023,
    meta: { short: "Leakage review" },
  }),
  paper({
    id: "p-bartel",
    title: "A critical examination of compound stability predictions from machine-learned formation energies",
    url: "https://doi.org/10.1038/s41524-020-00362-y",
    authors: "Bartel et al.",
    venue: "npj Comput. Mater.",
    year: 2020,
    meta: { short: "Bartel et al." },
  }),
];

export const CLAIMS: ClaimRow[] = [
  claim({
    id: "c1",
    title: "They made 41 of 58 targets.",
    paper: "p-alab",
    excerpt:
      "Over 17 days of operation, the A-Lab successfully synthesized 41 of 58 target materials that span 33 elements and 41 structural prototypes",
    depend: ["xrd-model"],
    meta: { method: "xrd", arrives: "alab" },
  }),
  claim({
    id: "c2",
    title: "The targets were new.",
    paper: "p-alab",
    excerpt:
      "All target materials considered in this work are new to the lab, that is, not present in the training data for the algorithms it uses to propose synthesis recipes",
    depend: ["gnome-2m"],
    meta: { method: "novelty", arrives: "alab" },
  }),
  claim({
    id: "o1",
    title: "Could a known material produce this pattern?",
    paper: "p-alab",
    excerpt: "For each sample, the phases identified by ML are confirmed with automated Rietveld refinement",
    qualify: ["c2"],
    from: "lab",
    meta: { method: "novelty", role: "objection", arrives: "alab" },
  }),
  claim({
    id: "prx-novel",
    title: "No new materials were discovered.",
    paper: "p-prx",
    excerpt:
      "These errors unfortunately lead to the conclusion that no new materials have been discovered in that work.",
    conflict: ["c2"],
    meta: { method: "novelty" },
  }),
  claim({
    id: "prx-disorder",
    title: "Two thirds of the successes are likely known disordered compounds.",
    paper: "p-prx",
    excerpt:
      "We find that two thirds of the claimed successful materials in Szymanski et al. are likely to be known compositionally disordered versions of the predicted ordered compounds.",
    conflict: ["c1", "c2"],
    meta: { method: "xrd" },
  }),
  claim({
    id: "prx-rietveld",
    title: "Automated Rietveld analysis is not yet reliable.",
    paper: "p-prx",
    excerpt: "Automated Rietveld analysis of powder x-ray diffraction data is not yet reliable.",
    qualify: ["xrd-model"],
    meta: { method: "xrd" },
  }),
  claim({
    id: "corr-36",
    title: "36 of the 40 reported successes hold.",
    paper: "p-correction",
    excerpt:
      "we have manually re-analyzed the diffraction patterns and have confirmed that the prediction platform came to the correct conclusion in 36 of its 40 reported successes, with 4 compounds being inconclusive",
    qualify: ["c1"],
    meta: { method: "xrd", arrives: "correction" },
  }),
  claim({
    id: "corr-novel",
    title: "New to the platform, not new to science.",
    paper: "p-correction",
    excerpt:
      "their intention was to indicate that the materials were new to the prediction platform, not necessarily new to science",
    conflict: ["c2"],
    meta: { method: "novelty", arrives: "correction" },
  }),
  claim({
    id: "corr-leak",
    title: "One target was in the training data.",
    paper: "p-correction",
    excerpt:
      "We have also removed one compound from the discussion (Zn2Cr3FeO8) that was mistakenly included in the training data.",
    conflict: ["c2"],
    meta: { method: "leakage", arrives: "correction" },
  }),
  claim({
    id: "gnome-2m",
    title: "Deep learning found 2.2 million stable structures.",
    paper: "p-gnome",
    excerpt:
      "improved efficiency enables the discovery of 2.2 million structures below the current convex hull, many of which escaped previous human chemical intuition",
    meta: { method: "stability" },
  }),
  claim({
    id: "cheetham-novel",
    title: "Scant evidence the predicted compounds are novel.",
    paper: "p-cheetham",
    excerpt:
      "We examine the claims of this work here, unfortunately finding scant evidence for compounds that fulfill the trifecta of novelty, credibility, and utility.",
    conflict: ["gnome-2m"],
    meta: { method: "novelty" },
  }),
  claim({
    id: "xrd-model",
    title: "A probabilistic model reads multi-phase XRD.",
    paper: "p-xrdaa",
    excerpt: "we designed a probabilistic deep learning algorithm to identify complex multi-phase mixtures",
    meta: { method: "xrd" },
  }),
  claim({
    id: "arrows-fewer",
    title: "Active learning finds precursors in fewer runs.",
    paper: "p-arrows",
    excerpt:
      "identifies effective precursor sets for each target while requiring substantially fewer experimental iterations",
    support: ["c1"],
    meta: { method: "planning" },
  }),
  claim({
    id: "dara-multi",
    title: "One pattern can fit several phase sets.",
    paper: "p-dara",
    excerpt:
      "multiple reference phases can often be fit to a single pattern, leading to potential misinterpretation when alternative solutions are overlooked",
    qualify: ["c1", "xrd-model"],
    meta: { method: "xrd" },
  }),
  claim({
    id: "leak-294",
    title: "Leakage has inflated results in 294 papers.",
    paper: "p-leakage",
    excerpt:
      "we find 17 fields where leakage has been found, collectively affecting 294 papers and, in some cases, leading to wildly overoptimistic conclusions",
    support: ["corr-leak"],
    meta: { method: "leakage" },
  }),
  claim({
    id: "bartel-stability",
    title: "Accurate energies do not imply accurate stability.",
    paper: "p-bartel",
    excerpt:
      "This work demonstrates that accurate predictions of formation energy do not imply accurate predictions of stability",
    qualify: ["gnome-2m"],
    meta: { method: "stability" },
  }),
  claim({
    id: "h1",
    title: "The A-Lab's new oxides can seed our cathode screen.",
    paper: "",
    excerpt:
      "Lab hypothesis: the Mn and Fe oxides reported as new by the A-Lab are untested cathode candidates worth a first electrochemistry pass.",
    depend: ["c2"],
    from: "lab",
    meta: { method: "novelty", role: "hypothesis" },
  }),
];

export const ROWS: Row[] = [...PAPERS, ...CLAIMS];

export type Link = { id: string; kind: LinkKind; source: string; target: string };

/** Every claim link as one edge, source being the claim that holds the list. */
export function claimLinks(claims: ClaimRow[] = CLAIMS): Link[] {
  return claims.flatMap((row) =>
    LINK_KINDS.flatMap((kind) =>
      row[kind].map((target) => ({ id: `${row.id}-${kind}-${target}`, kind, source: row.id, target })),
    ),
  );
}

export const METHOD_LABEL: Record<Method, string> = {
  xrd: "Phase identification by XRD",
  novelty: "Novelty claims",
  stability: "Stability prediction",
  planning: "Synthesis planning",
  leakage: "Training-data leakage",
};
