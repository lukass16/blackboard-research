import { createRequire } from "node:module";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { defaultClientConditions, defineConfig } from "vite";

// d3's package exports hide its browser bundle, which artefacts load as raw text (src/artefacts/libs.ts).
const d3Bundle = path.join(path.dirname(createRequire(import.meta.url).resolve("d3")), "d3.min.js");

export default defineConfig({
  // Relative asset paths so Electron can load the build from file://. The site build overrides this
  // with `--base=/app/` (`pnpm build:site`), because it is served from a sub-path of lilac-research.com.
  base: "./",
  plugins: [react()],
  // A pattern, not a plain key, so the `?raw` suffix survives the rewrite.
  // The `source` condition makes the artefact viewer load from its sources, so editing it hot-reloads.
  resolve: {
    alias: [{ find: /^d3\/dist\/d3\.min\.js/, replacement: d3Bundle }],
    conditions: ["source", ...defaultClientConditions],
  },
  // Fixed port: `pnpm dev` points Electron at it.
  server: { port: 5173, strictPort: true },
});
