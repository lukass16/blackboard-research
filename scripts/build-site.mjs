import { spawnSync } from "node:child_process";
import { access, cp, mkdir, rm } from "node:fs/promises";

// The viewer publishes its type declarations. The workspace typecheck reads those, then Vite builds /app.
const viewer = spawnSync("pnpm", ["--filter", "@lilac/artefact-viewer", "build"], { stdio: "inherit" });
if (viewer.status !== 0) process.exit(viewer.status ?? 1);
const web = spawnSync("pnpm", ["--filter", "@lilac/web", "build:site"], { stdio: "inherit" });
if (web.status !== 0) process.exit(web.status ?? 1);

await rm("dist", { recursive: true, force: true });
await mkdir("dist/fonts", { recursive: true });
// The same split on both hosts: / is the landing page, /demo/ the A-Lab demo, /app/ the workspace.
// The demo is the same build: its page loads the assets under /app/ and picks the demo by its path.
// The preview upload stores this directory under preview/, and the host rewrite adds that prefix.
await cp("web/dist-site", "dist/app", { recursive: true });
await mkdir("dist/demo", { recursive: true });
await cp("web/dist-site/index.html", "dist/demo/index.html");
await cp("site/index.html", "dist/index.html");
await cp("site/landing.css", "dist/landing.css");
await cp("site/landing.js", "dist/landing.js");
await cp("site/data-room", "dist/data-room", { recursive: true });
await cp("site/media", "dist/media", { recursive: true });
await cp("site/chalk-laptop.svg", "dist/chalk-laptop.svg");
await cp("site/favicon.svg", "dist/favicon.svg");
await cp("web/src/theme/fonts/Geist-Variable.woff2", "dist/fonts/Geist-Variable.woff2");
await cp("web/src/theme/fonts/Lora-Variable.woff2", "dist/fonts/Lora-Variable.woff2");

// The film stays out of git: the poster and captions are tracked, the mp4 is copied in before a publish.
// host.py refuses to publish a landing page whose film is neither in dist/ nor already in the bucket.
try {
  await access("site/media/blackboard-demo-v6.mp4");
} catch {
  console.warn("site/media/blackboard-demo-v6.mp4 is missing: the landing page shows the poster only.");
}
