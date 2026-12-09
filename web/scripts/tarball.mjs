// Builds the web app for the Lilac site (base /app/) and packs it into one tarball,
// `lilac-web-app-<version>.tgz`, whose root holds `index.html` and `assets/`. The site vendors the tarball
// instead of building lilac itself. A sidecar `.json` names the lilac commit and the sha256, so the site can
// say exactly what it vendored. Usage: pnpm tarball [destination-folder]

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const destination = path.resolve(process.argv[2] ?? ".tarball");
const site = path.resolve("dist-site");
mkdirSync(destination, { recursive: true });

// The build needs the workspace packages built first (core types, the artefact viewer).
execFileSync("pnpm", ["--filter", "@lilac/web^...", "build"], { stdio: "inherit" });
execFileSync("pnpm", ["run", "build:site"], { stdio: "inherit" });

/** Every file under `dir` as a `/`-separated path, in plain code-point order (not locale order). */
function listFiles(dir, prefix = "") {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory()
        ? listFiles(path.join(dir, entry.name), `${prefix}${entry.name}/`)
        : [`${prefix}${entry.name}`],
    )
    .sort();
}

/** One ustar record: a 512-byte header, then the data padded to a 512-byte boundary. */
function tarEntry(name, data) {
  if (Buffer.byteLength(name) > 100) throw new Error(`Path too long for a ustar header: ${name}`);
  const header = Buffer.alloc(512);
  const write = (text, offset) => header.write(text, offset, "ascii");
  const octal = (value, width) => `${value.toString(8).padStart(width - 1, "0")}\0`;
  write(name, 0);
  write(octal(0o644, 8), 100);
  write(octal(0, 8), 108); // uid
  write(octal(0, 8), 116); // gid
  write(octal(data.length, 12), 124);
  write(octal(0, 12), 136); // fixed mtime, so the same files always pack to the same bytes
  write("        ", 148); // checksum placeholder: eight spaces while summing
  write("0", 156); // regular file
  write("ustar\0", 257);
  write("00", 263);
  write(
    `${octal(
      header.reduce((sum, byte) => sum + byte, 0),
      7,
    )} `,
    148,
  );
  return Buffer.concat([header, data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
}

// Two zero blocks end the archive. `gzipSync` writes no timestamp or filename, so the .tgz is reproducible.
const archive = Buffer.concat([
  ...listFiles(site).map((name) => tarEntry(name, readFileSync(path.join(site, name)))),
  Buffer.alloc(1024),
]);
const bytes = gzipSync(archive, { level: 9 });

const file = `lilac-web-app-${version}.tgz`;
writeFileSync(path.join(destination, file), bytes);
const commit = execFileSync("git", ["rev-parse", "HEAD"]).toString().trim();
// Whole repo, not just web/: the bundle is built from core/ and packages/ too.
const dirty = execFileSync("git", ["status", "--porcelain"]).toString().trim() !== "";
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
