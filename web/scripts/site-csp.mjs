// The Content-Security-Policy the Lilac site sends with the web app at lilac-research.com/app. It lives
// here, next to the build, so the smoke test checks the very header the site is told to send.
// The reasoning for each directive is in the platform's vendor notes; keep both in step.

export const SITE_CSP = [
  // Nothing is allowed unless a directive below opens it.
  "default-src 'none'",
  // Our own bundle. 'unsafe-inline' is for artefact frames only: a `srcdoc` frame inherits this policy and
  // its own meta policy (frame-doc.ts) can only narrow it, and an artefact is a page with inline scripts.
  "script-src 'self' 'unsafe-inline'",
  // CodeMirror, xterm and React inject <style> and style attributes at runtime.
  "style-src 'self' 'unsafe-inline'",
  // Bundled logos, pasted and attached images, and data: URLs inside artefact frames.
  "img-src 'self' data: blob:",
  "media-src data: blob:",
  // Geist, Lora and KaTeX ship in the bundle; artefact frames get Lora as a data: URL.
  "font-src 'self' data:",
  // Same-origin site routes for tickets, and the relay's WebSocket.
  "connect-src 'self' wss://api.lilac-research.com",
  // pdf.js runs in an inlined (blob:) worker.
  "worker-src blob:",
  // Defence in depth: no plugins, no <base> hijack, no form posts off-site, and nobody frames /app.
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");
