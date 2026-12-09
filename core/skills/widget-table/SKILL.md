---
name: widget-table
description: You can generate a live table. Use it whenever the user wants results, options, a comparison or any list with columns in table form. The user can sort and edit it, and you can keep updating the same table.
license: Apache-2.0
metadata:
  author: lilac
---

# Table widget

A table is a live widget: a card in the chat that you keep updating. The user can sort it and edit its cells. You change it with ops, and the card redraws in place.

Use it for any request to make or show a table, instead of a markdown table. Post exactly one: this card, never also a markdown copy of the data, and never a second card.

## The loop

1. `list_widgets`. If a table already fits ("the results table"), reuse it: `update_widget` or `show_widget`. Never make a second one.
2. `create_widget` with `kind: "table"`, a `title`, and an `id` that is a short slug (`sweep-results`). It posts the card.
3. `update_widget` as work goes on. It redraws the card and posts nothing. Read it back with `list_widgets` and its `id` before you change cells: the user may have edited it, and the row ids you need are in that text.

`show_widget` posts the card again lower in the chat, when the work has moved on and the old card has scrolled away. The newest card is the live one, and older cards collapse to a link.

## Data

```json
{
  "columns": [
    { "label": "Model" },
    { "label": "Accuracy", "type": "number" },
    { "label": "Reproduced", "type": "check" }
  ],
  "rows": [{ "model": "ResNet", "accuracy": 0.88 }]
}
```

- A column is `label` and an optional `type`: `text` (default), `number` or `check` (true or false). Its `id` is the label as a slug (`Model` is `model`), or give `id`.
- A row is an object keyed by column id. A missing cell is empty. Numbers may be sent as text.
- A text cell may hold a few sentences (up to 2000 characters) when a short value would lose the point, like a finding or a note. It wraps in the card. Keep other cells short, and keep numbers and checks in `number` and `check` columns so they stay narrow.
- At most 500 rows and 20 columns.

## Ops

Send a list. It applies all together or not at all.

| Op | Fields |
| --- | --- |
| `add_rows` | `rows`: a list of row objects. Each new row gets an id (`r1`, `r2`, ...) |
| `set_cell` | `row` (id), `column` (id), `value` |
| `remove_rows` | `rows`: a list of row ids |
| `add_column` | `column`: `{ label, type? }` |
| `title` | `title` |

```json
[
  { "op": "set_cell", "row": "r1", "column": "accuracy", "value": 0.9 },
  { "op": "add_rows", "rows": [{ "model": "ViT", "accuracy": 0.91 }] }
]
```

## Rules

- Update, don't recreate. Never post a new message just to report a change: update the table.
- Every change is kept in the table's history with your name, so write only what you mean to keep.
- The user's edits are theirs. Do not overwrite a cell they changed unless new results truly replace it.
- Say in your line what the table shows. Do not repeat its rows in text.
