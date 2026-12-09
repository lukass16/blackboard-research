import { spawnSync } from "node:child_process";
import { access, cp, mkdir, rm } from "node:fs/promises";

// The viewer publishes its type declarations. The workspace typecheck reads those, then Vite builds /app.
const viewer = spawnSync("pnpm", ["--filter", "@lilac/artefact-viewer", "build"], { stdio: "inherit" });
if (viewer.status !== 0) process.exit(viewer.status ?? 1);
const web = spawnSync("pnpm", ["--filter", "@lilac/web", "build:site"], { stdio: "inherit" });
if (web.status !== 0) process.exit(web.status ?? 1);
const claims = spawnSync("pnpm", ["--filter", "@lilac/web", "build:claims"], { stdio: "inherit" });
if (claims.status !== 0) process.exit(claims.status ?? 1);

await rm("dist", { recursive: true, force: true });
await mkdir("dist/fonts", { recursive: true });
// Vite's site build is the workspace. The landing page sits beside it at /.
await cp("web/dist-site", "dist/app", { recursive: true });
await cp("site/index.html", "dist/index.html");
await cp("site/landing.css", "dist/landing.css");
await cp("site/landing.js", "dist/landing.js");
await cp("web/src/brand/chalk-laptop.png", "dist/chalk-laptop.png");
await cp("web/src/theme/fonts/Geist-Variable.woff2", "dist/fonts/Geist-Variable.woff2");
await cp("web/src/theme/fonts/Lora-Variable.woff2", "dist/fonts/Lora-Variable.woff2");
// The preview host serves this directory at /. The chat is that front door.
await cp("web/dist-claims", "dist", { recursive: true });
await cp("dist/claims.html", "dist/index.html");
await rm("dist/claims.html");

try {
  await access("site/demo.mp4");
  await cp("site/demo.mp4", "dist/demo.mp4");
} catch {
  // The landing frame stays empty until site/demo.mp4 exists.
}
