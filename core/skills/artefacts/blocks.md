# Artefact building blocks

Copy only what the page needs. The page owns its colors, so these carry their own palette: vivid
hues that read on white, one per series or stage, kept the same on every slide.

## Deck CSS

Put it in a `<style>` in the head. One `section.slide` is one idea. Tint any box with
`style="--c: var(--blue)"` (also `--orange`, `--green`, `--purple`, `--red`, `--teal`).

```css
:root { --blue: #2563eb; --orange: #ea580c; --green: #16a34a; --purple: #9333ea; --red: #dc2626; --teal: #0891b2; }
html { background: #fff; color: #14213d; }
body { max-width: 56rem; margin: 0 auto; padding: 0 1.25rem; font: 16px/1.5 system-ui, sans-serif; }
.slide { min-height: min(90vh, 34rem); display: flex; flex-direction: column; justify-content: center;
  gap: 1rem; padding: 2.5rem 0; border-bottom: 1px solid #e5e7eb; }
.slide h2 { font-size: clamp(1.7rem, 5vw, 2.6rem); line-height: 1.15; margin: 0; }
.kicker { margin: 0; font-size: .8rem; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: var(--c, var(--blue)); }
.note { margin: 0; color: #4b5563; }
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: 1rem; }
.stat { padding: .8rem 1rem; color: #374151; border-radius: 10px; border-top: 5px solid var(--c, var(--blue));
  background: color-mix(in srgb, var(--c, var(--blue)) 10%, #fff); }
.stat b { display: block; font-size: 2.2rem; line-height: 1.2; color: var(--c, var(--blue)); }
.chart svg { width: 100%; height: auto; display: block; }
.controls { display: flex; gap: 1rem; align-items: center; color: #374151; }
.controls input { flex: 1; min-width: 0; accent-color: var(--blue); }
.flow { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; }
.flow > span { padding: .5rem .9rem; border-radius: 8px; font-weight: 600; color: #14213d;
  border: 2px solid var(--c, var(--blue)); background: color-mix(in srgb, var(--c, var(--blue)) 14%, #fff); }
.flow > i { font-style: normal; color: #6b7280; }
```

Markup: a stat card is `<div class="stat" style="--c: var(--green)"><b>2%</b>fit error</div>`; a flow is
`<div class="flow"><span style="--c: var(--blue)">Data</span><i>→</i><span style="--c: var(--orange)">Model</span></div>`.

## Line chart, no dependencies

`chart(element, series, options)` draws an SVG line plot. A series is `{ name, x: [...], y: [...] }`, with
an optional `color` and `dash`. Series get distinct colors by default, a label at the line's end, and a
dash only as a second cue (series 2 and up). Options: `xlabel`, `ylabel`, `xlim`, `ylim`. Call it again
with new data to update it; a slider handler is the whole interactivity.

```js
function chart(el, series, o = {}) {
  const W = 640, H = 320, m = { l: 48, r: 64, t: 24, b: 36 };
  const palette = ["#2563eb", "#ea580c", "#16a34a", "#9333ea", "#dc2626", "#0891b2"];
  const dashes = ["", "7 4", "2 3", "8 3 2 3"];
  const [x0, x1] = o.xlim ?? [Math.min(...series.flatMap((s) => s.x)), Math.max(...series.flatMap((s) => s.x))];
  const [y0, y1] = o.ylim ?? [Math.min(...series.flatMap((s) => s.y)), Math.max(...series.flatMap((s) => s.y))];
  const px = (x) => m.l + ((x - x0) / (x1 - x0)) * (W - m.l - m.r);
  const py = (y) => H - m.b - ((y - y0) / (y1 - y0)) * (H - m.t - m.b);
  const ticks = (a, b) => Array.from({ length: 5 }, (_, i) => a + ((b - a) * i) / 4);
  const fmt = (v) => +v.toPrecision(3);
  const grid = ticks(y0, y1).map((v) => `<line x1="${m.l}" x2="${W - m.r}" y1="${py(v)}" y2="${py(v)}" stroke="#e5e7eb"/><text x="${m.l - 6}" y="${py(v) + 4}" text-anchor="end">${fmt(v)}</text>`).join("");
  const xt = ticks(x0, x1).map((v) => `<text x="${px(v)}" y="${H - m.b + 16}" text-anchor="middle">${fmt(v)}</text>`).join("");
  const lines = series.map((s, i) => {
    const color = s.color ?? palette[i % palette.length];
    const pts = s.x.map((x, j) => `${px(x)},${py(s.y[j])}`);
    return `<polyline fill="none" stroke="${color}" stroke-width="3" stroke-linejoin="round" stroke-dasharray="${s.dash ?? dashes[i % 4]}" points="${pts.join(" ")}"/><text x="${W - m.r + 6}" y="${py(s.y.at(-1)) + 4}" fill="${color}" font-weight="700">${s.name}</text>`;
  }).join("");
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${o.ylabel ?? "chart"}" font-size="12" fill="#4b5563">${grid}${xt}${lines}<text x="${(W + m.l - m.r) / 2}" y="${H - 2}" text-anchor="middle">${o.xlabel ?? ""}</text><text x="${m.l}" y="12">${o.ylabel ?? ""}</text></svg>`;
}
```

For bars, scatter, 3D, or diagram layout, load `plotly.js`, `d3.js`, or `mermaid.js` instead, and give
each trace its own color from the palette.
