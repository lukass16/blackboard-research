import assert from "node:assert/strict";
import { test } from "node:test";
import { frameCsp, frameDocument, inlineLibs, isExternalLink, LIBS, libsUsed } from "./frame-doc.js";
import { baseStyle, FRAME_BASE } from "./theme.js";

const view = `<!DOCTYPE html>
<html><head><script>fetch("https://example.org")</script>
<link rel="stylesheet" href="lilac:lib/artefact.css">
<script src="lilac:lib/plotly.js"></script>
<script src="lilac:lib/three.js"></script>
</head><body><div id="plot"></div></body></html>`;

test("only known lilac libraries are loaded", () => {
  assert.deepEqual(libsUsed(view), ["artefact.css", "plotly.js"]);
  assert.deepEqual(libsUsed("<p>no libraries</p>"), []);
});

test("library tags become inline text; unknown or missing ones are dropped", () => {
  const html = inlineLibs(view, { "artefact.css": "body{margin:0}", "plotly.js": 'var s="</script>";' });
  assert.match(html, /<style>body\{margin:0\}<\/style>/);
  // A closing tag inside library code is escaped, so the inline script is not cut short.
  assert.match(html, /<script>var s="<\\\/script>";<\/script>/);
  assert.doesNotMatch(html, /lilac:lib/);
  assert.doesNotMatch(html, /three\.js/);
});

test("the lockdown policy comes before anything the artefact wrote", () => {
  const doc = frameDocument(view, { csp: "<meta data-csp>", base: "<style data-theme></style>" }, {});
  assert.ok(doc.startsWith("<!doctype html><meta data-csp><style data-theme></style><script>"));
  // The artefact's own first script, which tries the network, runs only after the policy is in force.
  assert.ok(doc.indexOf("<meta data-csp>") < doc.indexOf('fetch("https://example.org")'));
  // Its doctype is dropped so the document has exactly one, at the very start.
  assert.equal(doc.match(/<!doctype/gi)?.length, 1);
});

test("the frame asks the app to open a link instead of navigating", () => {
  const doc = frameDocument("<a href='https://arxiv.org'>paper</a>", { csp: "", base: "" }, {});
  assert.match(doc, /event\.preventDefault\(\)/);
  assert.match(doc, /lilacOpen/);
});

test("only web and mail links leave the app", () => {
  assert.ok(isExternalLink("https://arxiv.org/abs/2510.24702"));
  assert.ok(isExternalLink("mailto:lab@example.org"));
  assert.ok(!isExternalLink("javascript:alert(1)"));
  assert.ok(!isExternalLink("file:///etc/passwd"));
  assert.ok(!isExternalLink("http//broken"));
});

test("the base stylesheet yields to the artefact and never carries the app's theme", () => {
  const rules = FRAME_BASE.trim().split("\n");
  // Zero specificity: any rule the artefact writes wins.
  assert.ok(rules.every((rule) => rule.startsWith(":where(")));
  // A fixed light page: the only variable is the reading font, so the app's light or dark never changes how a page looks.
  assert.deepEqual(FRAME_BASE.match(/var\(--[\w-]+/g), ["var(--lilac-reading-font"]);
  assert.match(FRAME_BASE, /color-scheme: light/);
  assert.equal(baseStyle(), `<style>${FRAME_BASE}</style>`);
});

test("the policy allows no network; fonts only inline, as data", () => {
  assert.match(frameCsp(), /default-src 'none'/);
  assert.match(frameCsp(), /font-src data:;/);
});

test("the reading font defaults to Lora with serif fallbacks and yields to the artefact", () => {
  assert.match(FRAME_BASE, /--lilac-reading-font: Lora, Georgia/);
  assert.match(FRAME_BASE, /:where\(html\) \{[^}]*font-family: var\(--lilac-reading-font\)/);
  // A host's choice (sans) and its @font-face rules land in the style tag.
  const style = baseStyle({ font: "sans-serif", fontFaces: "@font-face{font-family:Lora}" });
  assert.match(style, /^<style>@font-face\{font-family:Lora\}/);
  assert.match(style, /:where\(:root\) \{ --lilac-reading-font: sans-serif; \}/);
});

test("the annotation runtime runs after the artefact, not before", () => {
  const doc = frameDocument("<p>hi</p>", { csp: "", base: "", runtime: "<script>RUNTIME</script>" }, {});
  assert.ok(doc.indexOf("<p>hi</p>") < doc.indexOf("RUNTIME"));
});

test("every library the package lists is one it recognizes in a file", () => {
  assert.deepEqual(libsUsed(LIBS.map((name) => `<link href="lilac:lib/${name}">`).join("")), [...LIBS]);
});
