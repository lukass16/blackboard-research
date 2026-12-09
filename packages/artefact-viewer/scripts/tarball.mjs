// Builds the package and packs it into one tarball, `lilac-artefact-viewer-<version>.tgz`, for hosts that pin it
// instead of installing from a registry. A sidecar `.json` names the lilac commit and the sha256, so a host can
// say exactly what it vendored. Usage: pnpm tarball [destination-folder]

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const { name, version } = JSON.parse(readFileSync("package.json", "utf8"));
const destination = path.resolve(process.argv[2] ?? ".tarball");
mkdirSync(destination, { recursive: true });

execFileSync("pnpm", ["run", "build"], { stdio: "inherit" });
execFileSync("pnpm", ["pack", "--pack-destination", destination], { stdio: "inherit" });

const file = `${name.replace("@", "").replace("/", "-")}-${version}.tgz`;
const bytes = readFileSync(path.join(destination, file));
const commit = execFileSync("git", ["rev-parse", "HEAD"]).toString().trim();
const dirty = execFileSync("git", ["status", "--porcelain", "--", "."]).toString().trim() !== "";
const meta = {
  file,
  version,
  lilacCommit: commit,
  dirty,
  sha256: createHash("sha256").update(bytes).digest("hex"),
  bytes: bytes.length,
};
writeFileSync(path.join(destination, file.replace(/\.tgz$/, ".json")), `${JSON.stringify(meta, null, 2)}\n`);
console.log(JSON.stringify(meta));
