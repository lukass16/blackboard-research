import assert from "node:assert/strict";
import { test } from "node:test";
import { conversionText } from "./PdfActions";

test("a conversion reads as progress until its artefact arrives, then as nothing", () => {
  assert.deepEqual(conversionText({ state: "queued" }), {
    working: true,
    text: "Queued…",
  });
  assert.deepEqual(conversionText({ state: "converting" }), {
    working: true,
    text: "Converting…",
  });
  // The server is done but the pull has not brought the artefact yet.
  assert.equal(conversionText({ state: "ready" }).working, true);
  assert.deepEqual(conversionText({ state: "ready", artefact: "a.html" }), {
    working: false,
  });
});

test("a stopped conversion says why in a few words", () => {
  const failed = (error?: string) => conversionText({ state: "failed", error }).text;
  assert.equal(failed("not_configured: no ANTHROPIC_API_KEY"), "No conversion model set up");
  assert.equal(failed("model_error"), "Conversion failed");
  assert.equal(conversionText({ state: "no_pdf" }).text, "No PDF found");
  assert.equal(conversionText({ state: "over_cap" }).text, "Monthly budget used");
});
