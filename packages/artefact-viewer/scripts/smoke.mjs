// Proves the tarball works for a host that is not this workspace: pack it, install it into an empty Node
// project (npm brings the React peer), and run it. Needs the network, like any install. Usage: pnpm smoke
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "artefact-viewer-smoke-"));
execFileSync("node", ["scripts/tarball.mjs", scratch], { stdio: "inherit" });
const sidecar = readdirSync(scratch).find((name) => name.endsWith(".json"));
const { file } = JSON.parse(readFileSync(path.join(scratch, sidecar ?? ""), "utf8"));

const project = path.join(scratch, "project");
mkdirSync(project);
writeFileSync(
  path.join(project, "package.json"),
  JSON.stringify({ name: "smoke", type: "module", private: true }),
);
execFileSync("npm", ["install", "--no-audit", "--no-fund", path.join(scratch, file)], {
  cwd: project,
  stdio: "inherit",
});

writeFileSync(
  path.join(project, "check.mjs"),
  `
import assert from "node:assert/strict";
import { annotateHtml, readAnnotations, readMeta, frameDocument } from "@lilac/artefact-viewer";
import { ArtefactViewer } from "@lilac/artefact-viewer/react";
import { readFileSync } from "node:fs";

const page = '<html><head><title>Paper</title></head><body><p>Damping fits.</p></body></html>';
const marked = annotateHtml(page, { type: "add", annotation: { id: "n-1", at: "t", kind: "highlight", quote: "Damping", prefix: "", suffix: " fits.", comment: "why?" } });
assert.equal(readAnnotations(marked)[0].comment, "why?");
assert.equal(readMeta(marked, "file").title, "Paper");
assert.match(frameDocument(marked, { csp: "", base: "" }, {}), /Damping fits/);
assert.equal(typeof ArtefactViewer, "function");
assert.ok(readFileSync(new URL(import.meta.resolve("@lilac/artefact-viewer/artefact.css"))).length > 0);
console.log("tarball ok");
`,
);
execFileSync("node", ["check.mjs"], { cwd: project, stdio: "inherit" });
