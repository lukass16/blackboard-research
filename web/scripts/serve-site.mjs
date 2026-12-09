// A tiny static server for the site build, standing in for the Caddy box: the app lives under /app/, any
// other path under it falls back to index.html (single-page app), and every response carries the site's CSP.

import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".json": "application/json",
};

/**
 * Serves `dir` at `/app/` on a free local port. `api` may answer `/api/app/*` routes (the site's own
 * routes, not part of the bundle); `csp` is sent on every response. Resolves with the origin and a closer.
 */
export function serveSite(dir, { csp, api }) {
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    response.setHeader("content-security-policy", csp);
    if (pathname.startsWith("/api/app/")) {
      if (api?.(request, response)) return;
      response.writeHead(404, { "content-type": "application/json" });
      return response.end('{"message":"cannot reach /api/app"}');
    }
    if (!pathname.startsWith("/app/")) {
      response.writeHead(404);
      return response.end("not under /app/");
    }
    // A real file first. A missing path with an extension is a true 404 (a broken asset must not hide
    // behind index.html); any other path is a client-side route.
    const file = pathname.slice("/app/".length);
    const found = file.includes("..")
      ? undefined
      : await readFile(path.join(dir, file)).catch(() => undefined);
    if (!found && path.extname(file)) {
      response.writeHead(404);
      return response.end("missing");
    }
    response.writeHead(200, {
      "content-type": TYPES[found ? path.extname(file) : ".html"] ?? "application/octet-stream",
    });
    response.end(found ?? (await readFile(path.join(dir, "index.html"))));
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({
        origin: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise((done) => server.close(done)),
      }),
    ),
  );
}
