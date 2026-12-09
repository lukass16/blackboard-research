# Widgets

A **widget** is a small live card an agent puts in the chat and keeps updating: a table, a progress bar. It belongs to the chat, not to the project's files. It is identified by its `id`, a short slug the agent picks (`sweep-results`), so asking for "the table" again reaches the same widget.

## Data

`model.ts` holds the one definition, pure so the core and the app share it: `Widget` is a union on `kind`, and every widget has an `id`, `title`, `rev` (counts changes), who made and last changed it, and a `log` of what changed (newest last, capped at 200).

A kind is one entry of `WIDGET_KINDS`: `create` (checks the agent's `data`), `apply` (one op), `html` (a static body for Save), `describe` (text for an agent) and `valid`. To add a kind: its type and entry here, a component in `web/src/widgets/WidgetBody.tsx`, and a skill in `core/skills/widget-<kind>/`.

| Kind | Holds | Ops |
| --- | --- | --- |
| `table` | `columns` (`text`, `number`, `check`) and `rows` of cells keyed by column id | `add_rows`, `set_cell`, `remove_rows`, `add_column` |
| `progress` | `stages`, each `todo`, `active` or `done`. News goes in the `log`. No percent: the fill is the stages done, and `progressStatus` says active, idle or complete | `stage`, `add_stage`, `update` |

`title` is an op for every kind. `applyOps` applies a list all or nothing and makes one new revision. A bad op throws one sentence that names the valid ids.

## Storage

One file per widget: `.lilac/widgets/<id>.json`. It is hidden (a dot folder, not an artefact) and not committed: `widgets/` is in `MACHINE_ENTRIES` beside `channel.jsonl`, because a widget means nothing without the messages that show it.

`store.ts` is the only writer. Writes to one widget run one after another, and a file is replaced whole (temp file, then rename), so an agent's edit and a person's both land and a reader never sees half a file. After each write it calls `onChange`, which `main.ts` sends as `widgets/changed` with the whole widget.

## Showing

- **Chat.** `ChannelMessage.widget = { id }`, posted by `announceWidget`, the same seam as `show_graph`. The chat log stays append-only: an update never edits a message. Every card of the widget redraws from `widgets/changed` (`web/src/widgets/use-widget.ts`), so it is live, not a snapshot.
- **One live card.** Only the newest card for an id is drawn in full. Earlier ones collapse to a one-line link.
- **A person's edit** goes out as ops over `widgets/apply` as `you`, the same path as an agent's.

## Save as artefact

A person's button on the card, `widgets/save`, writes `artefacts/<id>.html`: a normal artefact page (`snapshot.ts`, a static table or stage list from the kind's `html`). It is a snapshot. The widget gets `saved: { path, rev }`, so the card can tell when the copy is older than the widget (`saved.rev < rev`), and saving again overwrites the same file. A file that is not the widget's own is never replaced: a taken name gets `-2`. No agent tool saves, so an agent cannot fill `artefacts/`.

## Agent tools

On the `lilac` MCP server, for any channel member (`mcp.ts`): `list_widgets`, `create_widget`, `update_widget`, `show_widget`. `create_widget` posts the card; with an id that exists it returns that widget and posts nothing, so the same widget is never made twice. `update_widget` posts nothing. `show_widget` posts the card again lower down. Each kind has a first-party skill saying what its `data` and `ops` look like; a test runs the skill's own examples.

## Files

| File | Does |
| --- | --- |
| `model.ts` | types, `WIDGET_KINDS`, `createWidget`, `applyOps`, `asWidget`, ids |
| `table.ts` | the table kind |
| `progress.ts` | the progress kind and `progressStatus` |
| `snapshot.ts` | `renderSnapshot`: the artefact page Save writes |
| `html.ts` | `escapeHtml` |
| `store.ts` | `openWidgets`: list, read, create, apply, save |
| `rpc.ts` | the `widgets/*` handlers |
| `mcp.ts` | the four tools |
| `widgets.test.ts` | unit tests |
