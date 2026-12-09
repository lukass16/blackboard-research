/**
 * One claim, the passage it was cut from, and the two readings that sit on it.
 * The audit is the first reading. The lab's mark stays beside it. A fail is kept
 * only when the passage that justifies it is still in the paper.
 */

export type CheckStatus = "pass" | "partial" | "fail" | "not reported";

export type CheckId = "reproducibility" | "data" | "metric" | "leakage";

export type Check = {
  id: CheckId;
  status: CheckStatus;
  /** One short sentence. Empty when the paper never says. */
  note: string;
  /** Words from the paper. A fail without them is not a fail. */
  evidence?: string;
  /** The lab struck this result. It stays on the card. */
  struck?: boolean;
};

export type Opposite = {
  text: string;
  control: string;
  /** The paper does not report the control, so the objection stays open. */
  open: boolean;
};

export type LabAction = "accept" | "overrule" | "pin";

export type LabVerdict = "rely" | "caution" | "don't";

export type LabMark = {
  action: LabAction;
  note: string;
  verdict?: LabVerdict;
};

/** The row the graph can store. The screen reads this same shape. */
export type Claim = {
  id: string;
  text: string;
  excerpt: string;
  locator: string;
  page?: number;
  checks: Check[];
  opposite?: Opposite;
  lab?: LabMark;
  /** A later paper narrowed or dropped the claim. */
  aside?: string;
};

export const CHECK_ORDER: CheckId[] = ["reproducibility", "data", "metric", "leakage"];

export const CHECK_LABEL: Record<CheckId, string> = {
  reproducibility: "Could someone rerun this?",
  data: "Is there enough data?",
  metric: "Does the measurement fit?",
  leakage: "Could the test have leaked into training?",
};

export const VERDICT_LABEL: Record<LabVerdict, string> = {
  rely: "Rely on",
  caution: "Use with caution",
  "don't": "Don't rely on",
};

const norm = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

/** A sentence short enough to read on a card. */
export function shorten(text: string): string {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean).slice(0, 12);
  if (!words.length) return "";
  const sentence = words.join(" ").replace(/[.,;:]+$/, "");
  return `${sentence}.`;
}

export function blankChecks(): Check[] {
  return CHECK_ORDER.map((id) => ({ id, status: "not reported", note: "" }));
}

/** Drop a fail the paper does not contain. Not reported stays not reported. */
export function substantiate(checks: Check[], paper: string): Check[] {
  const hay = norm(paper);
  return checks.map((check) => {
    if (check.status !== "fail") return check;
    const evidence = check.evidence?.trim();
    const held = evidence && hay.includes(norm(evidence).slice(0, 80));
    if (held) return check;
    return {
      ...check,
      status: "partial" as const,
      evidence: undefined,
      note: check.note || "The doubt is not tied to a passage.",
    };
  });
}

function mentioned(text: string, pattern: RegExp) {
  return pattern.test(text);
}

/** Fixed rules. The same excerpt always gets the same first reading. */
export function scoreClaim(
  claim: { text: string; excerpt: string },
  paper: string,
): Pick<Claim, "checks" | "opposite"> {
  const excerpt = claim.excerpt;
  const blob = `${paper}\n${excerpt}`;
  const novelty = mentioned(claim.text, /\b(new|novel|first)\b/i);
  const xrd = mentioned(excerpt, /x-ray diffraction|\bxrd\b/i);
  const known = mentioned(excerpt, /known[- ]phase|database of known/i);

  const reproducibility: Check = mentioned(
    blob,
    /github\.com|zenodo|code is available|data (is|are) available/i,
  )
    ? { id: "reproducibility", status: "pass", note: "A code or data link is in the paper." }
    : { id: "reproducibility", status: "not reported", note: "" };

  const data: Check = mentioned(excerpt, /only powder xrd|one technique|single sample|\bn\s*=\s*1\b/i)
    ? { id: "data", status: "partial", note: "The result rests on one measurement.", evidence: excerpt }
    : mentioned(excerpt, /\b\d{2,}\b/) && mentioned(excerpt, /target|sample|participant|patient|compound/i)
      ? { id: "data", status: "pass", note: "A count is reported.", evidence: excerpt }
      : { id: "data", status: "not reported", note: "" };

  const metric: Check =
    novelty && xrd && !known
      ? {
          id: "metric",
          status: "fail",
          note: "An XRD match can show a phase formed. It cannot show the phase is new.",
          evidence: excerpt,
        }
      : novelty && !mentioned(excerpt, /measur|diffraction|accuracy|baseline|assay/i)
        ? {
            id: "metric",
            status: "partial",
            note: "The excerpt does not name a measurement.",
            evidence: excerpt,
          }
        : { id: "metric", status: "pass", note: "The measurement can support this wording." };

  const leakage: Check = mentioned(blob, /training data|training set|in the training/i)
    ? {
        id: "leakage",
        status: "partial",
        note: "Training data is mentioned. Overlap is not shown.",
        evidence: excerpt,
      }
    : { id: "leakage", status: "not reported", note: "" };

  const opposite: Opposite | undefined = novelty
    ? {
        text: "A known material could make this pattern.",
        control: "Compare it with known phases.",
        open: !known,
      }
    : mentioned(claim.text, /%|accuracy/i)
      ? {
          text: "The model may just predict the common answer.",
          control: "A baseline that always gives the majority answer.",
          open: !mentioned(excerpt, /baseline|majority/i),
        }
      : undefined;

  return { checks: substantiate([reproducibility, data, metric, leakage], blob), opposite };
}

/** The lab's mark sits beside the audit. Overrule strikes a result. It does not delete it. */
export function applyLab(claim: Claim, action: LabAction, note: string): Claim {
  const written = note.trim();
  if (action === "overrule") {
    return {
      ...claim,
      checks: claim.checks.map((check) =>
        check.status === "fail" || check.status === "partial" ? { ...check, struck: true } : check,
      ),
      lab: { action, note: written || "We read it differently.", verdict: "rely" },
    };
  }
  if (action === "pin") {
    return { ...claim, lab: { action, note: written, verdict: claim.lab?.verdict } };
  }
  const failed = claim.checks.some((check) => check.status === "fail" && !check.struck);
  return {
    ...claim,
    lab: { action: "accept", note: written || "Agreed.", verdict: failed ? "don't" : "rely" },
  };
}

/** A highlight becomes a claim. The excerpt is the passage, not a paraphrase. */
export function claimFromHighlight(id: string, excerpt: string, paper: string, page?: number): Claim {
  const text = shorten(excerpt);
  return {
    id,
    text,
    excerpt: excerpt.trim(),
    locator: page ? `p. ${page}` : "Selection",
    page,
    ...scoreClaim({ text, excerpt }, paper),
  };
}
