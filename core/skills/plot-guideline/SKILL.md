---
name: plot-guideline
description: How to draw a plot inside a lilac note. Use whenever a note needs a figure, a chart, or a diagram of numbers, before writing the plot block.
license: Apache-2.0
metadata:
  author: lilac
---

# Plots in notes

A lilac note is Markdown. A plot is an inline SVG in a `{html}` fence, with the numbers written
into the block. Nothing outside the note is loaded, so the note stays readable offline and in git.

````markdown
```{html}
<svg viewBox="0 0 100 60" width="320" role="img" aria-label="loss by step">
  <polyline fill="none" stroke="var(--text)" points="0,50 40,30 100,8" />
</svg>
```
````

## Rules

- Inline SVG only. No outside libraries, no network, no images fetched at view time.
- Colors come from the note's theme: `var(--text)`, `var(--muted)`, `var(--border)`, `var(--bg)`.
  Use no other color. The frame inherits the note's font; set no font family.
- Draw axes in `var(--border)` and labels in `var(--muted)`. Data is `var(--text)`.
  Tell series apart by dash pattern or marker, not by color.
- Put the plotted numbers in the SVG itself (as points or as text), computed by a script you ran.
  Never invent a value.
- Keep the block under 6 KB. For more data, plot a summary and name the file that holds the rest.
- Give the SVG a `viewBox` and an `aria-label` that says what it shows.
- Side-by-side figures go in one flex row of small SVGs, each with a label above and its values below.

A plot supports one claim. Say the claim in a sentence above the block.
