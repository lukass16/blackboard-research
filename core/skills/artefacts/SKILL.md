---
name: artefacts
description: How to write a lilac artefact, a self-contained HTML page the user reads beside the chat. Use when the user or the coordinator asks for an artefact, a note page, a view, slides, or an explainer, and before writing any file in artefacts/ or .lilac/views/.
license: Apache-2.0
metadata:
  author: lilac
---

# Artefacts

An artefact is one self-contained `.html` file that a **person** reads beside the chat, in a sandboxed
frame with no network. Write for that reader: clear, succinct, high-level, easy to read in ten seconds.

## Principles

1. **Human first.** Say the point in the title or the first line. Cut every sentence that does not
   serve it. Short beats complete; link or name the file that holds the detail.
2. **Stay lean. Cut more than you add.** Before writing, list `artefacts/` and `.lilac/views/`. Update the
   artefact that exists instead of adding a second one. Delete what is stale, in a page or a whole file
   (git keeps the history). If you are unsure something is outdated, ask: "This looks out of date; update or
   remove it?" Review old artefacts whenever you touch the folder.
3. **Show, don't tell.** One idea per section, a big heading, then a figure: a diagram, a plot, a stat, an
   animation, a slider. Choose whatever gives the most intuition for the system, model, or process. Prose
   is the caption. Draw only when it matters, and take the fast path (`blocks.md`); do not polish.
4. **It is an interface.** Full HTML and JS are allowed: sliders, toggles, live plots, canvas. The
   sandbox has no network; libraries come from `lilac:lib/<name>`.
5. **Color and style are yours.** Use lots of color: it carries meaning and makes a page vivid. The page owns its look; Lilac's light or dark mode never touches it.

## Types

| Type | What it is | File |
| --- | --- | --- |
| `note` | A page the user also edits: a result, a derivation, a summary | `artefacts/<slug>.html` |
| `view` | A visual or a slide-style explainer. Only agents edit it | `.lilac/views/<slug>.html` |

The slug is lowercase words joined by hyphens, such as `envelope-fit`. Do not overwrite another
artefact unless you are updating it. Ready-made pieces (slide layout, stat card, chart helper) are in
`blocks.md`; two finished examples are in `examples/`.

## Note

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Envelope fit</title>
<script type="application/json" id="lilac-artefact">
{"v":1,"id":"a-7k2m9q","type":"note","title":"Envelope fit","createdBy":"Numerics","createdAt":"2026-11-06T10:02:00Z"}
</script>
<link rel="stylesheet" href="lilac:lib/artefact.css">
<link rel="stylesheet" href="lilac:lib/katex.css">
<script src="lilac:lib/katex.js"></script>
</head>
<body>
<article id="lilac-doc">
<h1 data-lilac-id="b1">Envelope fit</h1>
<p data-lilac-id="b2">Damping <span data-lilac-math="inline">\gamma = 0.20</span> fits the envelope within 2%.</p>
<aside data-lilac-callout="note" data-lilac-id="b3">The frequency was held at the measured value.</aside>
</article>
<script>
for (const el of document.querySelectorAll("[data-lilac-math]"))
  katex.render(el.textContent, el, { displayMode: el.dataset.lilacMath === "display", throwOnError: false });
</script>
</body>
</html>
```

- The body is one `<article id="lilac-doc">`. Its blocks are only `h1` to `h3`, `p`, `ul`, `ol`, `li`,
  `blockquote`, `pre` with `code`, `table`, `figure` with `img` (a `data:` URI) and `figcaption`, `hr`,
  and `<aside data-lilac-callout="note">`. Inside a block: `a`, `strong`, `em`, `code`, and math.
- Every top-level block has a `data-lilac-id` (`b1`, `b2`, and so on), unique in the file.
- Math is TeX source: `<span data-lilac-math="inline">` or `<div data-lilac-math="display">`.
- A plot or anything interactive in a note goes in its own block:
  `<section data-lilac-block="html" data-lilac-id="b4">`, with its markup and scripts inside.

## View

A view's body is free HTML. For an explainer, make it a deck: one `section.slide` per idea.

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Envelope against damping</title>
<script type="application/json" id="lilac-artefact">
{"v":1,"id":"a-3hx8wd","type":"view","title":"Envelope against damping","createdBy":"Theory","createdAt":"2026-11-06T10:05:00Z"}
</script>
<style>/* paste the deck CSS from blocks.md */</style>
</head>
<body>
<section class="slide">
  <p class="kicker">Result</p>
  <h2>Stronger damping shortens the envelope</h2>
  <div class="stats"><div class="stat"><b>2%</b>fit error</div></div>
  <p class="note">Numbers from <code>sweep.py</code>.</p>
</section>
</body>
</html>
```

## Slides

- One idea per slide. A heading that states the point (a noun phrase or a real question), a figure, at
  most one or two short lines. If a slide needs a table of sentences, it needs a picture instead.
- Figure first: it gets about two thirds of the space. Keep a model looking the same on every slide, and
  introduce one symbol or case at a time, on the slide that explains it.
- Few icons, no decoration. A tuple, a labelled schematic, or a stat beats a clip-art row.
- Label a made-up curve as illustrative. Every number from a script you ran or a file in the project;
  never invent a value.
- Small pieces first: a deck of three strong slides beats ten thin ones.

## Color and style

The page owns its appearance and looks the same whatever theme Lilac is in. Lilac injects no colors, no
theme variables, and no `color-scheme`; a page that sets nothing gets a white page and the system font.

- **Use color generously.** Give each series, category, or stage its own hue, and keep that meaning on every
  slide. Use the palette in `blocks.md`. Color first, dashes or markers only as a second cue.
- Tint boxes and stat cards with the series color; use a bold color for the one thing to look at.
- Set a `background` and its `color` together, and keep text contrast at 4.5:1 or more.
- `lilac:lib/artefact.css` is an optional plain light base for note-like pages; it is not a theme.
- Want a dark mode? Build it in the page (a toggle, or `prefers-color-scheme`). Otherwise do not.

## Size

The frame fills its panel and scrolls. The panel may be narrow (a sidebar) or wide (the center).

- Lay out with `%`, `rem`, `max-width`, and `flex` or `grid` with `minmax(0, 1fr)`. No fixed pixel widths.
- Give a plot a width of `100%`. Give an `svg` a `viewBox`, not a pixel `width`. Pass `responsive: true`
  to Plotly, or redraw from a `ResizeObserver` for d3 and canvas.
- Let tables and `pre` scroll sideways instead of widening the page.

## Rules

- The metadata block `#lilac-artefact` is the first script in the head. Set `type`, `title`,
  `createdBy` (your name in the channel), and `createdAt` (UTC). The `id` is `a-` and six random
  lowercase letters or digits. When you edit, keep `id`, `createdBy`, and `createdAt` as they are.
- Libraries load only as `lilac:lib/<name>`: `artefact.css` (the base look), `katex.css`, `katex.js`,
  `plotly.js`, `d3.js`, `mermaid.js`. Nothing else loads. There is no CDN, no `fetch`, and no image from
  a URL. Put the data in the file. Prefer the dependency-free helpers in `blocks.md`; load a library
  only when you need what it does (3D, heavy interaction, diagram layout).
- Keep a file under 2 MB. For more data, show a summary and name the file in `.lilac/outputs/`.
- A link is an `https` URL. It opens in the user's browser.
- To edit, read the file first, because the user may have changed it. Change only what needs it, keep
  each block's `data-lilac-id`, and remove what is out of date.
- If the file has a `<script type="application/json" id="lilac-annotations">` block, keep it exactly. It
  holds what the person marked. Never add, edit, or remove an item; you may rewrite the body freely,
  because each mark finds its place again by its quote.
- After you write an artefact, put its path on its own line in your reply, such as
  `artefacts/envelope-fit.html`, so the user can open it.

## Reading the person's marks

A person's highlights and comments are key context: they say what mattered to them. Each item in the
annotation block is one line of JSON, so one command lists them:

```sh
rg '"kind":"highlight"' artefacts/envelope-fit.html
```

A highlight has the `quote` it marks, the words around it (`prefix`, `suffix`), and an optional `comment`.
Read the comment as the person's note on that quote. Items of kind `text` and `ink` are marks on the page
itself and carry no quote; skip them. `by` is always a person. An item with `state`, `proposedBy`, `reason`
or `cite` is reserved for later; leave it as it is. Paper artefacts also carry `authors`, `published` and a
`source` (`link`, `pdfSha256`, `converter`) in the metadata block. The full format is in
`docs/artefact-format.md`.

For a plot inside a Markdown note (`.md`), follow `plot-guideline` instead.
