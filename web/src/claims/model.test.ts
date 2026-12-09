import assert from "node:assert/strict";
import { test } from "node:test";
import { applyLab, scoreClaim, substantiate } from "./model";

const novel = "All target materials considered in this work are new to the lab.";
const xrd = "The synthesis products are characterized by X-ray diffraction (XRD).";

test("a novelty claim measured only by XRD fails, and the excerpt is the evidence", () => {
  const scored = scoreClaim({ text: "The targets were new.", excerpt: `${xrd} ${novel}` }, novel);
  const metric = scored.checks.find((check) => check.id === "metric");
  assert.equal(metric?.status, "fail");
  assert.match(metric?.evidence ?? "", /X-ray diffraction/);
  assert.equal(scored.opposite?.open, true);
});

test("a fail with no passage becomes partial, and not reported stays not reported", () => {
  const checks = substantiate(
    [
      { id: "metric", status: "fail", note: "Unsourced." },
      { id: "data", status: "not reported", note: "" },
    ],
    "The paper says nothing of the sort.",
  );
  assert.equal(checks[0]?.status, "partial");
  assert.equal(checks[1]?.status, "not reported");
});

test("overrule keeps the failed check and strikes it", () => {
  const scored = scoreClaim({ text: "The targets were new.", excerpt: `${xrd} ${novel}` }, novel);
  const next = applyLab(
    { id: "c1", text: "The targets were new.", excerpt: `${xrd} ${novel}`, locator: "¶2", ...scored },
    "overrule",
    "",
  );
  assert.equal(next.lab?.verdict, "rely");
  assert.equal(
    next.checks.some((check) => check.status === "fail" && check.struck),
    true,
  );
});

test("accepting a failed claim is don't rely on", () => {
  const scored = scoreClaim({ text: "The targets were new.", excerpt: `${xrd} ${novel}` }, novel);
  const next = applyLab(
    { id: "c2", text: "The targets were new.", excerpt: `${xrd} ${novel}`, locator: "¶2", ...scored },
    "accept",
    "XRD cannot show it is new.",
  );
  assert.equal(next.lab?.verdict, "don't");
  assert.equal(next.lab?.note, "XRD cannot show it is new.");
});
