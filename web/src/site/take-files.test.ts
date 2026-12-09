import assert from "node:assert/strict";
import { test } from "node:test";
import { isWrittenArtefact, takeProjectFiles } from "./take-files";

test("an artefact file leaves the chat as its path", () => {
  const html = "<!doctype html><html><head><title>Envelope</title></head><body><p>Fit.</p></body></html>";
  const reply = `The fit is in the page.\n\n<blackboard-file path="artefacts/envelope-fit.html">\n${html}\n</blackboard-file>\n\nartefacts/envelope-fit.html`;
  const taken = takeProjectFiles(reply);
  assert.equal(taken.files.length, 1);
  assert.equal(taken.files[0]?.path, "artefacts/envelope-fit.html");
  assert.equal(taken.files[0]?.body, html);
  assert.equal(taken.text.includes(html), false);
  assert.match(taken.text, /artefacts\/envelope-fit\.html/);
  assert.equal(isWrittenArtefact("artefacts/envelope-fit.html"), true);
});

test("a path that leaves the project is not saved", () => {
  const taken = takeProjectFiles(`<blackboard-file path="../secret.html"><p>no</p></blackboard-file>\nKept.`);
  assert.deepEqual(taken.files, []);
  assert.equal(taken.text, "Kept.");
});
