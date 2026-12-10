// The annotation runtime: plain JavaScript that runs inside the artefact's sandboxed frame. The frame has an
// opaque origin, so the host page cannot touch its DOM. The runtime draws the marks there and talks to the
// host over `postMessage`:
//
//   host → frame  { type: "config", tool, tools, editable, items, options }   what to show, which tool is on, and its settings
//                 { type: "ai", passages }   AI-written passages ({ text, score }) to shade; [] clears them
//                 { type: "reveal", id } · { type: "goTo", heading }   scroll to a mark or a heading
//   frame → host  { type: "ready" } · { type: "op", op } · { type: "detached", ids }
//
// It is a string, not TypeScript, because it must run in the frame. The pure anchoring part is separate
// (`ANCHOR_JS`) so unit tests can run it in Node.

import type { AnnotationOp } from "./annotations.js";
import { isAnnotation } from "./annotations.js";
import { DEFAULT_OPTIONS, type Tool, type ToolOptions } from "./tools.js";

/**
 * Text-quote anchoring: find a highlight's words again after the page changed. It tries three steps and
 * stops at the first that finds the quote: the exact text, the text without spacing and case, then the
 * closest near match. Where a quote occurs more than once, the copy whose neighbors match best wins.
 * `findQuote` returns the `{ start, end }` offsets in `full`, or null when the quote is lost.
 */
export const ANCHOR_JS = `
const NEAR_MATCH = 0.8;      // a near match must be at least this similar to the quote
const NEAR_MAX_QUOTE = 600;  // longer quotes and bigger pages skip the near step: it costs quote x page
const NEAR_MAX_WORK = 5e7;
function commonHead(a, b) { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; return n; }
function commonTail(a, b) { let n = 0; while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++; return n; }
function quoteAt(full, start, end, context = 32) {
  return { quote: full.slice(start, end), prefix: full.slice(Math.max(0, start - context), start), suffix: full.slice(end, end + context) };
}
// How well the words around \`at..at + length\` match the anchor's prefix and suffix.
function contextScore(full, at, length, anchor) {
  return commonTail(full.slice(Math.max(0, at - anchor.prefix.length), at), anchor.prefix) +
    commonHead(full.slice(at + length, at + length + anchor.suffix.length), anchor.suffix);
}
// The text lowercased with every run of whitespace as one space. \`at[i]\` is where character i came from.
function squash(text) {
  let flat = "", at = [], gap = false;
  for (let i = 0; i < text.length; i++) {
    if (/\\s/.test(text[i])) { if (!gap) { flat += " "; at.push(i); } gap = true; continue; }
    gap = false;
    for (const c of text[i].toLowerCase()) { flat += c; at.push(i); }
  }
  return { flat, at };
}
// The lowest edit distance between \`needle\` and any stretch of \`hay\` (Sellers), with that stretch's offsets.
// Ties go to the stretch whose neighbors match best.
function nearest(hay, needle, anchor) {
  const m = needle.length;
  let cost = new Int32Array(m + 1).map((_, i) => i), begin = new Int32Array(m + 1);
  let nextCost = new Int32Array(m + 1), nextBegin = new Int32Array(m + 1);
  let best = null;
  for (let j = 1; j <= hay.length; j++) {
    nextBegin[0] = j;
    for (let i = 1; i <= m; i++) {
      const diagonal = cost[i - 1] + (needle[i - 1] === hay[j - 1] ? 0 : 1), skipHay = cost[i] + 1, skipNeedle = nextCost[i - 1] + 1;
      if (diagonal <= skipHay && diagonal <= skipNeedle) { nextCost[i] = diagonal; nextBegin[i] = begin[i - 1]; }
      else if (skipHay <= skipNeedle) { nextCost[i] = skipHay; nextBegin[i] = begin[i]; }
      else { nextCost[i] = skipNeedle; nextBegin[i] = nextBegin[i - 1]; }
    }
    [cost, nextCost] = [nextCost, cost]; [begin, nextBegin] = [nextBegin, begin];
    const hit = { start: begin[m], end: j, cost: cost[m] };
    if (hit.end > hit.start && (!best || hit.cost < best.cost ||
      (hit.cost === best.cost && contextScore(hay, hit.start, hit.end - hit.start, anchor) > contextScore(hay, best.start, best.end - best.start, anchor)))) best = hit;
  }
  return best && 1 - best.cost / m >= NEAR_MATCH ? best : null;
}
function findQuote(full, anchor) {
  const hits = [];
  for (let at = full.indexOf(anchor.quote); anchor.quote && at >= 0; at = full.indexOf(anchor.quote, at + 1)) hits.push(at);
  if (hits.length > 0) {
    const start = hits.reduce((best, at) => (contextScore(full, at, anchor.quote.length, anchor) > contextScore(full, best, anchor.quote.length, anchor) ? at : best));
    return { start, end: start + anchor.quote.length };
  }
  if (!anchor.quote.trim()) return null;
  const page = squash(full), quote = squash(anchor.quote).flat.trim();
  const flat = { quote, prefix: squash(anchor.prefix).flat, suffix: squash(anchor.suffix).flat };
  const spots = [];
  for (let at = page.flat.indexOf(quote); at >= 0; at = page.flat.indexOf(quote, at + 1)) spots.push({ start: at, end: at + quote.length });
  if (spots.length === 0 && quote.length <= NEAR_MAX_QUOTE && quote.length * page.flat.length <= NEAR_MAX_WORK) {
    const near = nearest(page.flat, quote, flat);
    if (near) spots.push(near);
  }
  if (spots.length === 0) return null;
  const spot = spots.reduce((best, s) => (contextScore(page.flat, s.start, s.end - s.start, flat) > contextScore(page.flat, best.start, best.end - best.start, flat) ? s : best));
  return { start: page.at[spot.start], end: page.at[spot.end - 1] + 1 };
}
// Finds a passage the host quotes without any context, e.g. AI-written text from a detector. The text may
// differ from the page in spacing and case, or be split by inline markup (\`a<b>b</b>\` has no space between nodes),
// so letters are compared with every whitespace character dropped. Otherwise the near-match steps of findQuote run.
function findPassage(full, text) {
  const letters = (value) => {
    let flat = "", at = [];
    for (let i = 0; i < value.length; i++) {
      if (/\\s/.test(value[i])) continue;
      for (const c of value[i].toLowerCase()) { flat += c; at.push(i); }
    }
    return { flat, at };
  };
  const want = letters(text).flat;
  if (!want) return null;
  const page = letters(full);
  const first = page.flat.indexOf(want);
  if (first >= 0) return { start: page.at[first], end: page.at[first + want.length - 1] + 1 };
  return findQuote(full, { quote: text.trim(), prefix: "", suffix: "" });
}
`;

const STYLE = `
#lilac-layer { position: absolute; left: 0; top: 0; pointer-events: none; z-index: 2147483000; font: 14px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--text, #111); }
#lilac-layer * { box-sizing: border-box; }
#lilac-capture { position: absolute; inset: 0; cursor: crosshair; touch-action: none; }
#lilac-layer[data-tool="text"] #lilac-capture { cursor: text; }
/* The eraser works by position, so marks must not take the pointer from the layer under them. */
#lilac-layer[data-tool="erase"] .lilac-text, #lilac-layer[data-tool="erase"] #lilac-ink .hit { pointer-events: none; }
/* A text box grows with what is typed: it is as wide as its longest line, up to a limit, then wraps. */
.lilac-text { position: absolute; width: max-content; max-width: 20rem; min-width: 1.5em; padding: 3px 8px; border-radius: 8px; background: transparent; color: var(--text, #111); font-weight: 500; white-space: pre-wrap; overflow-wrap: anywhere; pointer-events: auto; cursor: text; outline: none; transition: background 0.12s, box-shadow 0.12s; }
.lilac-text:hover { background: rgba(128, 128, 128, 0.12); }
.lilac-text:focus { background: rgba(128, 128, 128, 0.14); box-shadow: 0 0 0 2px rgba(128, 128, 128, 0.3); }
#lilac-ink { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; }
#lilac-ink .stroke { fill: none; stroke: var(--text, #111); stroke-linecap: round; stroke-linejoin: round; }
/* A wide invisible copy of each stroke, so a thin line is easy to click. */
#lilac-ink .hit { fill: none; stroke: transparent; stroke-width: 12px; }
#lilac-layer:not([data-tool="draw"]) #lilac-ink .hit { pointer-events: stroke; cursor: pointer; }
.lilac-pop { position: absolute; z-index: 2147483001; pointer-events: auto; }
/* The page is always light, so these float as dark glass over it, like the app's own menus. */
.lilac-pop button { padding: 5px 12px; border: none; border-radius: 999px; background: rgba(28, 28, 32, 0.96); backdrop-filter: blur(16px) saturate(1.4); color: #ededef; font: 500 12px system-ui, -apple-system, "Segoe UI", sans-serif; cursor: pointer; box-shadow: 0 6px 20px rgba(0, 0, 0, 0.3); transition: background 0.12s; }
.lilac-pop button:hover { background: rgba(48, 48, 54, 0.92); }
/* The comment box on a highlight: a textarea, with Delete on the left and Save on the right. */
.lilac-card { width: 16rem; padding: 10px; border-radius: 16px; background: rgba(28, 28, 32, 0.96); backdrop-filter: blur(20px) saturate(1.4); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.06), 0 12px 32px rgba(0, 0, 0, 0.35); color: #ededef; }
.lilac-card textarea { display: block; width: 100%; min-height: 4.5em; padding: 6px 8px; border: none; border-radius: 10px; background: rgba(255, 255, 255, 0.07); color: #ededef; font: 13px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; resize: none; outline: none; }
.lilac-card textarea::placeholder { color: rgba(237, 237, 239, 0.45); }
.lilac-card textarea:focus { background: rgba(255, 255, 255, 0.1); }
.lilac-card .row { display: flex; justify-content: space-between; margin-top: 8px; }
.lilac-card .row:empty { display: none; }
.lilac-card button { box-shadow: none; backdrop-filter: none; background: rgba(255, 255, 255, 0.08); }
.lilac-card button:hover { background: rgba(255, 255, 255, 0.14); }
.lilac-card .row button:first-child { color: #f87171; }
.lilac-card .row button:last-child { background: #ededef; color: #19191c; }
.lilac-card .row button:last-child:hover { background: #fff; }
.lilac-flash { outline: 2px solid var(--accent, #a89bcc); outline-offset: 2px; border-radius: 6px; }
`;

const MAIN_JS = `
const post = (message) => parent.postMessage({ lilacAnnot: message }, "*");
const root = document.documentElement;
let tool = "", tools = [], editable = false, items = [], options = ${JSON.stringify(DEFAULT_OPTIONS)}, pop = null, drawing = null;
let editing = null; // the text box being typed in: { commit }
let stale = false;  // a redraw was held back while typing
// The eraser cursor: a small block with its tip at the lower left.
const ERASER_CURSOR = "url(\\"data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M7 21h13M5 15l8-9 6 6-6 7H9z" fill="#fff" stroke="#111" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>') + "\\") 5 19, auto";
const DEFAULT_HIGHLIGHT = ${JSON.stringify(DEFAULT_OPTIONS.color)};
const safeColor = (value) => (/^#[0-9a-f]{6}$/i.test(value) ? value : "");
let marks = []; // highlight annotations that were found on the page, with their ranges
let anchored = { full: "", hits: new Map() }; // where each highlight was found, for this page text

const style = document.createElement("style");
style.textContent = ${JSON.stringify(STYLE)};
document.head.append(style);
// One stylesheet for the highlight colors in use: the browser paints each color from its own named group.
const colors = document.createElement("style");
document.head.append(colors);
let groups = [];
const layer = document.createElement("div");
layer.id = "lilac-layer";
const capture = document.createElement("div");
capture.id = "lilac-capture";
const ink = document.createElementNS("http://www.w3.org/2000/svg", "svg");
ink.id = "lilac-ink";
layer.append(capture, ink);
root.append(layer);

const newId = () => "n-" + Math.random().toString(36).slice(2, 10);

// ----- the page's text, as one string with node boundaries
function indexText() {
  const nodes = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement && !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(node.parentElement.tagName)
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT,
  });
  for (let node; (node = walker.nextNode()); ) nodes.push(node);
  let full = "";
  const starts = nodes.map((node) => { const start = full.length; full += node.data; return start; });
  return { nodes, starts, full };
}
function rangeFor(index, start, end) {
  const locate = (offset) => {
    let i = index.starts.length - 1;
    while (i > 0 && index.starts[i] > offset) i--;
    return [index.nodes[i], offset - index.starts[i]];
  };
  const [startNode, startOffset] = locate(start);
  const [endNode, endOffset] = locate(end - 1);
  const range = document.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset + 1);
  return range;
}
function offsetOf(index, node, offset) {
  const at = node.nodeType === 3 ? index.nodes.indexOf(node) : -1;
  if (at >= 0) return index.starts[at] + offset;
  const probe = document.createRange();
  probe.setStart(node, offset);
  probe.collapse(true);
  const next = index.nodes.findIndex((text) => probe.comparePoint(text, 0) >= 0);
  return next < 0 ? index.full.length : index.starts[next];
}

${ANCHOR_JS}

// ----- points: an element by child indexes from <body>, and a position inside its box
function pointFromEvent(event) {
  capture.style.pointerEvents = "none";
  let element = document.elementFromPoint(event.clientX, event.clientY) || document.body;
  capture.style.pointerEvents = "auto";
  if (element === root) element = document.body;
  const path = [];
  for (let node = element; node && node !== document.body; node = node.parentElement)
    path.unshift([...node.parentElement.children].indexOf(node));
  const box = element.getBoundingClientRect();
  const clamp = (value) => Math.min(1, Math.max(0, value));
  return { path, fx: box.width ? clamp((event.clientX - box.left) / box.width) : 0, fy: box.height ? clamp((event.clientY - box.top) / box.height) : 0 };
}
function pageXY(point) {
  let element = document.body;
  for (const step of point.path) { element = element && element.children[step]; }
  if (!element) return null;
  const box = element.getBoundingClientRect();
  return [box.left + point.fx * box.width + scrollX, box.top + point.fy * box.height + scrollY];
}
const pageWidth = () => root.clientWidth || 1;

// ----- drawing the marks
function render() {
  // Redrawing would replace the box being typed in, so it waits for the box to finish.
  if (editing) { stale = true; return; }
  stale = false;
  layer.style.width = root.scrollWidth + "px";
  layer.style.height = root.scrollHeight + "px";
  for (const child of [...layer.children]) if (child !== capture && child !== ink) child.remove();
  ink.replaceChildren();
  const index = indexText();
  // Finding a quote that moved is slow on a long page, so a redraw of the same text reuses the last answer.
  if (index.full !== anchored.full) anchored = { full: index.full, hits: new Map() };
  marks = [];
  const detached = [];
  for (const item of items) {
    if (item.kind === "highlight") {
      const key = item.id + item.quote;
      if (!anchored.hits.has(key)) anchored.hits.set(key, findQuote(index.full, item));
      const hit = anchored.hits.get(key);
      if (!hit) detached.push(item.id);
      else marks.push({ item, range: rangeFor(index, hit.start, hit.end) });
    } else if (item.kind === "ink") {
      const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
      group.dataset.id = item.id;
      const d = item.points.map(([x, y], i) => (i ? "L" : "M") + x * pageWidth() + " " + y * pageWidth()).join(" ");
      const stroke = strokePath("stroke", d);
      stroke.setAttribute("stroke-width", item.width || 2);
      if (safeColor(item.color)) stroke.style.stroke = item.color;
      group.append(stroke, strokePath("hit", d));
      ink.append(group);
    } else {
      const xy = pageXY(item.point);
      if (!xy) { detached.push(item.id); continue; }
      layer.append(textBox(item, xy[0], xy[1]));
    }
  }
  paintHighlights();
  post({ type: "detached", ids: detached });
}
// ----- AI passages: shaded by score through named highlight groups, so the page's own markup is untouched
const AI_LEVELS = 5; // score 0..1 falls into one of these strengths
const aiStyle = document.createElement("style");
aiStyle.textContent = Array.from({ length: AI_LEVELS }, (_, i) =>
  "::highlight(lilac-ai-" + i + ") { background-color: rgba(245, 158, 11, " + (0.14 + 0.07 * i).toFixed(2) + "); }").join("\\n");
document.head.append(aiStyle);
let aiPassages = [];
function paintAi() {
  if (!CSS.highlights) return;
  const levels = Array.from({ length: AI_LEVELS }, () => []);
  if (aiPassages.length) {
    const index = indexText();
    for (const { text, score } of aiPassages) {
      const hit = findPassage(index.full, text);
      if (hit) levels[Math.min(AI_LEVELS - 1, Math.floor(score * AI_LEVELS))].push(rangeFor(index, hit.start, hit.end));
    }
  }
  levels.forEach((ranges, i) => {
    if (ranges.length) CSS.highlights.set("lilac-ai-" + i, new Highlight(...ranges));
    else CSS.highlights.delete("lilac-ai-" + i);
  });
}
function strokePath(className, d) {
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("class", className);
  path.setAttribute("d", d);
  return path;
}
// The browser paints highlights itself, so they never change the page's own markup.
function paintHighlights() {
  if (!CSS.highlights) return;
  for (const name of groups) CSS.highlights.delete(name);
  // One group per color, and per "has a comment", since a commented highlight is also underlined.
  const byStyle = new Map();
  for (const { item, range } of marks) {
    const key = (safeColor(item.color) || DEFAULT_HIGHLIGHT) + (item.comment ? "u" : "");
    byStyle.set(key, [...(byStyle.get(key) || []), range]);
  }
  groups = [...byStyle.keys()].map((_, i) => "lilac-hl-" + i);
  // Hex plus an alpha pair (about 45%): the highlight pseudo-element does not take color-mix().
  colors.textContent = [...byStyle.keys()].map((key, i) => "::highlight(lilac-hl-" + i + ") { background-color: " + key.slice(0, 7) + "73;" + (key.length > 7 ? " text-decoration: underline dotted; text-decoration-thickness: 2px;" : "") + " }").join("\\n");
  [...byStyle.values()].forEach((ranges, i) => CSS.highlights.set(groups[i], new Highlight(...ranges)));
}

// ----- text boxes
// A box is edited where it sits. Leaving it saves the text, and emptying it removes the box.
function textBox(item, x, y, isNew) {
  const box = document.createElement("div");
  box.className = "lilac-text";
  box.dataset.id = item.id;
  box.textContent = item.text;
  box.style.left = x + "px";
  box.style.top = y + "px";
  box.style.fontSize = (item.size || 14) + "px";
  if (safeColor(item.color)) box.style.color = item.color;
  if (!editable) return box;
  try { box.contentEditable = "plaintext-only"; } catch { box.contentEditable = "true"; }
  box.addEventListener("focus", () => { editing = { commit }; });
  box.addEventListener("blur", () => commit());
  box.addEventListener("keydown", (event) => { if (event.key === "Escape") box.blur(); });
  function commit() {
    if (!editing) return;
    editing = null;
    const text = box.innerText.trim();
    if (isNew && !text) box.remove();
    else if (isNew) post({ type: "op", op: { type: "add", annotation: { ...item, text } } });
    else if (!text) post({ type: "op", op: { type: "remove", id: item.id } });
    else if (text !== item.text) post({ type: "op", op: { type: "update", annotation: { ...item, text } } });
    if (stale) render();
  }
  return box;
}

// ----- the box a click on a mark opens: Delete for a stroke, a comment and Delete for a highlight
// Closing the box saves a changed comment, so clicking away keeps what was typed, as a text box does.
function closePop() {
  const open = pop;
  pop = null;
  open?.commit?.();
  open?.el.remove();
}
function showPop(el, x, y) {
  el.className += " lilac-pop";
  el.style.left = Math.max(8, Math.min(x, root.scrollWidth - 256)) + "px";
  el.style.top = y + 8 + "px";
  root.append(el);
}
function popButton(label, onclick) {
  const button = document.createElement("button");
  button.textContent = label;
  button.onclick = onclick;
  return button;
}
function openDelete(id, x, y) {
  closePop();
  if (!editable) return;
  const el = document.createElement("div");
  el.append(popButton("Delete", () => { closePop(); post({ type: "op", op: { type: "remove", id } }); }));
  pop = { el };
  showPop(el, x, y);
}
function openComment(item, x, y) {
  closePop();
  if (!editable && !item.comment) return;
  const el = document.createElement("div");
  el.className = "lilac-card";
  const area = document.createElement("textarea");
  area.value = item.comment || "";
  area.placeholder = "Add a comment";
  area.readOnly = !editable;
  const row = document.createElement("div");
  row.className = "row";
  if (editable) row.append(popButton("Delete", () => { pop.commit = null; closePop(); post({ type: "op", op: { type: "remove", id: item.id } }); }), popButton("Save", () => closePop()));
  el.append(area, row);
  // An empty comment removes the field, so a highlight never keeps a blank one.
  const commit = () => {
    const comment = area.value.trim();
    if (comment === (item.comment || "")) return;
    const { comment: _, ...rest } = item;
    post({ type: "op", op: { type: "update", annotation: comment ? { ...rest, comment } : rest } });
  };
  pop = { el, commit };
  area.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { pop.commit = null; closePop(); }
    else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) closePop();
  });
  showPop(el, x, y);
  area.focus();
}
const stamp = () => ({ id: newId(), at: new Date().toISOString() });

// ----- tools
capture.addEventListener("click", (event) => {
  if (tool !== "text") return;
  closePop();
  const item = { ...stamp(), kind: "text", point: pointFromEvent(event), text: "", size: options.textSize, color: options.color };
  const box = textBox(item, event.pageX, event.pageY, true);
  layer.append(box);
  box.focus();
});
capture.addEventListener("pointerdown", (event) => {
  if (tool !== "draw") return;
  capture.setPointerCapture(event.pointerId);
  const path = strokePath("stroke", "");
  path.setAttribute("stroke-width", options.penWidth);
  path.style.stroke = options.color;
  ink.append(path);
  drawing = { path, points: [] };
});
capture.addEventListener("pointermove", (event) => {
  if (!drawing) return;
  drawing.points.push([(event.pageX) / pageWidth(), (event.pageY) / pageWidth()]);
  drawing.path.setAttribute("d", drawing.points.map(([x, y], i) => (i ? "L" : "M") + x * pageWidth() + " " + y * pageWidth()).join(" "));
});
capture.addEventListener("pointerup", () => {
  if (!drawing) return;
  const { path, points } = drawing;
  drawing = null;
  path.remove();
  if (points.length > 1) post({ type: "op", op: { type: "add", annotation: { ...stamp(), kind: "ink", points, width: options.penWidth, color: options.color } } });
});
// Eraser: pressing and dragging removes every mark the pointer passes over.
let erasing = null; // ids already erased in this drag
function eraseAt(event) {
  const hit = [];
  for (const box of layer.querySelectorAll(".lilac-text")) {
    const r = box.getBoundingClientRect();
    if (event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom) hit.push(box);
  }
  const at = new DOMPoint(event.pageX, event.pageY);
  for (const path of ink.querySelectorAll(".hit")) if (path.isPointInStroke(at)) hit.push(path.parentElement);
  for (const element of hit) forget(element.dataset.id, element);
  for (const mark of [...marks]) {
    if ([...mark.range.getClientRects()].some((r) => event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom)) {
      marks = marks.filter((other) => other !== mark);
      forget(mark.item.id);
      paintHighlights();
    }
  }
}
function forget(id, element) {
  if (erasing.has(id)) return;
  erasing.add(id);
  if (element) element.style.display = "none";
  post({ type: "op", op: { type: "remove", id } });
}
capture.addEventListener("pointerdown", (event) => {
  if (tool !== "erase") return;
  capture.setPointerCapture(event.pointerId);
  erasing = new Set();
  eraseAt(event);
});
capture.addEventListener("pointermove", (event) => { if (erasing) eraseAt(event); });
capture.addEventListener("pointerup", () => { erasing = null; });
ink.addEventListener("click", (event) => {
  const id = event.target.closest("[data-id]")?.dataset.id;
  if (id) openDelete(id, event.pageX, event.pageY);
});
// Selecting text with the highlight tool marks it. Clicking an existing highlight offers to delete it.
document.addEventListener("mouseup", (event) => {
  if (pop?.el.contains(event.target)) return;
  const selection = getSelection();
  if (editable && tool === "highlight" && selection && !selection.isCollapsed && selection.rangeCount) {
    const range = selection.getRangeAt(0);
    const index = indexText();
    const start = offsetOf(index, range.startContainer, range.startOffset);
    const end = offsetOf(index, range.endContainer, range.endOffset);
    selection.removeAllRanges();
    if (end > start) post({ type: "op", op: { type: "add", annotation: { ...stamp(), kind: "highlight", ...quoteAt(index.full, start, end), color: options.color } } });
    return;
  }
  if (["text", "draw", "erase"].includes(tool)) return;
  const hit = marks.find(({ range }) => [...range.getClientRects()].some((box) => event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom));
  if (hit) {
    post({ type: "select", id: hit.item.id });
    openComment(hit.item, event.pageX, event.pageY);
  }
  else closePop();
});

// ----- from the host
function reveal(id) {
  const item = items.find((candidate) => candidate.id === id);
  if (!item) return;
  const mark = marks.find((candidate) => candidate.item.id === id);
  const target = mark ? mark.range.startContainer.parentElement : layer.querySelector('[data-id="' + id + '"]') || ink.querySelector('[data-id="' + id + '"]');
  target?.scrollIntoView({ block: "center", behavior: "smooth" });
  target?.classList.add("lilac-flash");
  setTimeout(() => target?.classList.remove("lilac-flash"), 1200);
}
addEventListener("message", (event) => {
  const message = event.source === parent && event.data && event.data.lilacAnnot;
  if (!message) return;
  if (message.type === "config") {
    // New marks arrive while a box is still being typed in; only switching tools ends the edit.
    if (message.tool !== tool) editing?.commit();
    ({ tool, tools, editable, items, options } = message);
    layer.dataset.tool = tool;
    root.style.cursor = "";
    // Only these tools claim the page's clicks. Highlight needs the native selection.
    capture.style.pointerEvents = ["text", "draw", "erase"].includes(tool) ? "auto" : "none";
    capture.style.cursor = tool === "erase" ? ERASER_CURSOR : "";
    closePop();
    render();
  } else if (message.type === "ai") {
    aiPassages = (Array.isArray(message.passages) ? message.passages : []).filter((p) => p && typeof p.text === "string" && Number.isFinite(p.score) && p.score > 0).map((p) => ({ text: p.text, score: Math.min(1, p.score) }));
    paintAi();
  } else if (message.type === "reveal") reveal(message.id);
  else if (message.type === "goTo") document.querySelectorAll("h1, h2, h3")[message.heading]?.scrollIntoView({ behavior: "smooth" });
});
new ResizeObserver(render).observe(document.body);
post({ type: "ready" });
`;

/** The `<script>` the frame document ends with. */
export const runtimeScript = () => `<script>(() => {${MAIN_JS}})();</script>`;

/** A passage a detector judged AI-written. `score` is the likelihood, 0 to 1. */
export type AiPassage = { text: string; score: number };

/** What the host tells the frame. */
export type HostMessage =
  | {
      type: "config";
      tool: Tool | "";
      tools: Tool[];
      editable: boolean;
      items: unknown[];
      options: ToolOptions;
    }
  | { type: "ai"; passages: AiPassage[] }
  | { type: "reveal"; id: string }
  | { type: "goTo"; heading: number };

/** What the frame tells the host. The frame runs untrusted HTML, so every field is checked before use. */
export type FrameMessage =
  | { type: "ready" }
  | { type: "op"; op: AnnotationOp }
  | { type: "detached"; ids: string[] }
  | { type: "select"; id: string };

export function readFrameMessage(data: unknown): FrameMessage | undefined {
  const message = (data as { lilacAnnot?: Record<string, unknown> } | null)?.lilacAnnot;
  if (!message || typeof message !== "object") return undefined;
  if (message.type === "ready") return { type: "ready" };
  if (message.type === "select" && typeof message.id === "string") return { type: "select", id: message.id };
  if (message.type === "detached" && Array.isArray(message.ids))
    return { type: "detached", ids: message.ids.filter((id): id is string => typeof id === "string") };
  const op = message.op as Record<string, unknown> | undefined;
  if (message.type !== "op" || !op) return undefined;
  if (op.type === "remove" && typeof op.id === "string")
    return { type: "op", op: { type: "remove", id: op.id } };
  if ((op.type === "add" || op.type === "update") && isAnnotation(op.annotation))
    return { type: "op", op: { type: op.type, annotation: op.annotation } };
  return undefined;
}
