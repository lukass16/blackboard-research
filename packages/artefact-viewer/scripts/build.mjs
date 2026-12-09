// Builds `dist/`: one bundled ES module per entry (Node and browsers load it as is), the declarations, and the stylesheet.
// A plain `tsc` build does not load in Node, because the sources import each other without file extensions.

import { spawnSync } from "node:child_process";
import { cpSync, rmSync } from "node:fs";
import { build } from "esbuild";

rmSync("dist", { recursive: true, force: true });

await build({
  entryPoints: { "core/index": "src/core/index.ts", "react/index": "src/react/index.ts" },
  outdir: "dist",
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2023",
  jsx: "automatic",
  // The host owns React. The core part imports nothing, so it stays a single file.
  external: ["react", "react-dom", "react/jsx-runtime"],
});

const types = spawnSync("pnpm", ["exec", "tsc", "-p", "tsconfig.build.json"], { stdio: "inherit" });
if (types.status !== 0) process.exit(types.status ?? 1);

cpSync("src/artefact.css", "dist/artefact.css");
