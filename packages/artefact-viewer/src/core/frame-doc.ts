// Builds the document an artefact frame runs. Pure string work, so the rules are unit-tested without a DOM.

/**
 * Libraries an artefact may load as `lilac:lib/<name>`. The host ships them, so the frame needs no
 * network, and an export can inline the same text.
 */
export const LIBS = ["artefact.css", "katex.css", "katex.js", "plotly.js", "d3.js", "mermaid.js"] as const;
export type LibName = (typeof LIBS)[number];

const LIB_REF = /lilac:lib\/([\w.-]+)/g;
const LIB_SCRIPT = /<script\b[^>]*\bsrc\s*=\s*["']lilac:lib\/([\w.-]+)["'][^>]*>\s*<\/script>/gi;
const LIB_LINK = /<link\b[^>]*\bhref\s*=\s*["']lilac:lib\/([\w.-]+)["'][^>]*>/gi;

const isLib = (name: string): name is LibName => (LIBS as readonly string[]).includes(name);

/** The known libraries this HTML refers to. Unknown names are left alone and simply fail to load. */
export function libsUsed(html: string): LibName[] {
  return [...new Set([...html.matchAll(LIB_REF)].map((match) => match[1] ?? ""))].filter(isLib);
}

/**
 * Each `lilac:lib` script or stylesheet becomes inline text. Inline is the only kind of script the
 * frame's policy runs, and the packaged app serves from `file://`, which a sandboxed frame cannot fetch.
 */
export function inlineLibs(html: string, libs: Partial<Record<LibName, string>>): string {
  // A `</script` inside library code would end the tag early. `<\/script` means the same to JS.
  const script = (_: string, name: string) =>
    isLib(name) && libs[name] !== undefined
      ? `<script>${libs[name].replace(/<\/script/gi, "<\\/script")}</script>`
      : "";
  const style = (tag: string, name: string) =>
    /\brel\s*=\s*["']?stylesheet/i.test(tag) && isLib(name) && libs[name] !== undefined
      ? `<style>${libs[name]}</style>`
      : "";
  return html.replace(LIB_SCRIPT, script).replace(LIB_LINK, style);
}

/** No network at all: only inline script and style, and `data:` or `blob:` media and fonts (the host's reading font). */
export function frameCsp() {
  return `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:;">`;
}

/** Only these leave the app, in the default browser. Anything else (a relative path, `javascript:`) does nothing. */
export function isExternalLink(href: string) {
  try {
    return ["http:", "https:", "mailto:"].includes(new URL(href).protocol);
  } catch {
    return false;
  }
}

// Clicks on links never navigate the frame: the app opens them outside. In-page `#anchors` still scroll.
const LINK_CATCHER = `<script>
document.addEventListener("click", (event) => {
  const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
  if (!link || (link.getAttribute("href") || "").startsWith("#")) return;
  event.preventDefault();
  parent.postMessage({ lilacOpen: link.href }, "*");
}, true);
</script>`;

// Zoom: Ctrl/Cmd with the wheel (a trackpad pinch arrives the same way) or with + − 0 asks the host, which
// keeps the level (one per viewer) and answers it. The page scales with the point under the pointer held still.
const ZOOM_SCRIPT = `<script>
(() => {
  let zoom = 1;
  let pointer;
  const ask = (factor) => parent.postMessage({ lilacZoom: { factor, x: pointer && pointer.x, y: pointer && pointer.y } }, "*");
  addEventListener("pointermove", (event) => { pointer = { x: event.clientX, y: event.clientY }; }, true);
  addEventListener("wheel", (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    pointer = { x: event.clientX, y: event.clientY };
    ask(Math.exp(-event.deltaY / 200));
  }, { passive: false });
  addEventListener("keydown", (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    const factor = event.key === "=" || event.key === "+" ? 1.1 : event.key === "-" ? 1 / 1.1 : event.key === "0" ? 0 : undefined;
    if (factor === undefined) return;
    event.preventDefault();
    ask(factor);
  });
  addEventListener("message", (event) => {
    const set = event.source === parent && event.data && event.data.lilacZoom;
    if (!set || typeof set.zoom !== "number" || set.zoom === zoom) return;
    // Text reflows as the page zooms, so the anchor is the spot of the element under the pointer, not a ratio.
    const x = set.x ?? innerWidth / 2;
    const y = set.y ?? innerHeight / 2;
    const target = document.elementFromPoint(x, y);
    const before = target && target.getBoundingClientRect();
    zoom = set.zoom;
    document.documentElement.style.zoom = String(zoom);
    if (!target || !before || !before.width || !before.height) return;
    const after = target.getBoundingClientRect();
    scrollBy(
      after.left + ((x - before.left) / before.width) * after.width - x,
      after.top + ((y - before.top) / before.height) * after.height - y,
    );
  });
})();
</script>`;

/**
 * The full frame document. The lockdown policy comes first, before anything the artefact wrote, so no
 * script of its own can run ahead of it. Then a neutral base style, then the artefact with its libraries
 * inlined, then the annotation runtime (`parts.runtime`) once the page is parsed.
 * A second `<html>` or `<head>` tag from the artefact merges into the first, as browsers always do.
 */
export function frameDocument(
  html: string,
  parts: { csp: string; base: string; runtime?: string },
  libs: Partial<Record<LibName, string>>,
) {
  const body = inlineLibs(html.replace(/^\s*<!doctype[^>]*>/i, ""), libs);
  return `<!doctype html>${parts.csp}${parts.base}${LINK_CATCHER}${ZOOM_SCRIPT}${body}${parts.runtime ?? ""}`;
}
