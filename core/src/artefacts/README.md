# Artefacts

An **artefact** is one self-contained `.html` file that a person reads, and often edits, beside the chat. Agents write artefacts as ordinary files, because every harness already writes HTML well. The core lists them, reads them, and tells the UI when one changes.

There are two types:

| Type | Who edits | Where |
| --- | --- | --- |
| `note` | People and agents | `artefacts/` |
| `view` | Agents only. People view and highlight it | `.lilac/views/` until the user keeps it, then `artefacts/` |

`artefacts/` is visible, so it shows in the file tree and goes into git like any project file. `.lilac/views/` is hidden but still committed, so a chat that shows a view still has it after a restart.

## Metadata

What lilac knows about a file sits in the file, in one JSON block in the head. A copied or exported artefact still describes itself.

```html
<script type="application/json" id="lilac-artefact">
{"v":1,"id":"a-7k2m","type":"note","title":"Envelope fit","createdBy":"Numerics","createdAt":"2026-11-06T10:02:00Z"}
</script>
```

Every field is optional. A file without a readable block is a `view`, so lilac never offers to edit HTML it did not write. The title falls back to `<title>`, then to the file name.

## Agents

The first-party `artefacts` skill (`core/skills/artefacts/SKILL.md`) teaches agents the format and the goals (written for a human reader, lean, visual, slide-like when it helps): a note and a view template, a deck pattern, `blocks.md` (deck CSS, stat card, a dependency-free chart helper), `examples/`, the block set a note may use, the libraries, and how to edit without losing ids or highlights. Agents write the file with their own tools. Nothing else is needed: the watcher reports the write and the UI re-reads it. A test checks that both templates parse as artefacts, and a web test checks that the libraries the skill names are the ones the app ships.

Views go in `.lilac/views/`. That folder is not gitignored, so a view the chat showed is still there after a restart. Keeping a view moves it to `artefacts/` (milestone 2).

## In the app

An artefact opens in one **Artefacts** window (`web/src/artefacts/`), from its header toggle or from any `.html` file in the tree or a chat link, whether or not it has a metadata block. Opening another artefact replaces the one it shows. Opening only reads the file: a plain page is shown as a `view` titled from its `<title>`, and nothing is written back.

- **New artefacts.** When an agent writes a new artefact, the window opens on it. If another artefact is open, or the user has an unsent draft or an editor focused, a chat line names the new artefact instead.

- **Sidebar.** Every artefact, kept or not, shows in the left sidebar's own foldable **Artefacts** section, below Files, each row with its title, who made it, and when. Their `.html` files leave the Files tree. Other files in `artefacts/` stay there.
- **Placement.** An artefact overrides every side pane and shows as just the file: no dock tab, one slim row with its file name, a move button and close. It collapses the left sidebar, and in the **sidebar** placement (the default) it is the right-hand dock's only visible window (the others hide, keeping their sizes); **central** puts it in the middle column in place of the chat (the composer stays) and collapses the right pane. Everything reopens when the artefact closes, unless the user toggled it meanwhile. The move button swaps the placements, and opening another artefact keeps the placement of the one on screen. From the tree, a chat link, or an agent, every open takes the same path (`openArtefact` in `App.tsx`).
- **Opened from Finder.** The packaged macOS app lists itself for `.html` files. A file opened that way shows centrally. With no project open, or one that does not contain the file, it shows in a standalone viewer that needs no core, with the three annotation tools (saved into the opened file, listed or not), a left pane for the outline and marks, and a Chat button. "Open in Lilac" and Chat open the file in the known project that holds it. A file in no project asks for one (copy it into `artefacts/`, or hard-link it so both share one file), then opens it there. See `desktop/src/open-file.ts`.
- **Annotations.** A reader can mark any artefact: put a text box on the page, draw with a pen, or highlight text (the center view and the dock are the same component; the dock shows icons only). Marks are stored in the file as a `<script type="application/json" id="lilac-annotations">` block and written through `artefacts/write`, which takes the text the edit was based on and returns the disk copy if an agent changed the file meanwhile. The viewer is the standalone `packages/artefact-viewer` package; see [the design note](../../../docs/artefact-primitive.md).
- **Frame.** The file runs in a sandboxed frame with an opaque origin and no network. The lockdown policy is the first thing in the frame's document, then a neutral, zero-specificity base stylesheet (`FRAME_BASE`: white page, system font). The app's theme, color scheme and colors never enter the frame, so a page looks the same in light and dark Lilac unless its own HTML implements a mode. The frame fills its pane and scrolls inside; page layout is the artefact's own (the skill's *Size* section).
- **Libraries.** `lilac:lib/<name>` loads a library bundled with the app as inline text: `artefact.css` (the base look), `katex.css`, `katex.js`, `plotly.js`, `d3.js`, `mermaid.js`.
- **Links.** A clicked link never navigates the frame. Web and mail links open in the default browser; the desktop shell also refuses any frame navigation to a real address.

## Code

```text
format.ts   folders, which paths are artefacts, reading the metadata block
store.ts    list, read, and the change events
```

| Method | Does |
| --- | --- |
| `artefacts/list` | every artefact in both folders, newest first |
| `artefacts/read` | one file's HTML and its entry. Any `.html` in the project, not only listed ones |
| `artefacts/changed` | pushed after a write or a delete. The UI re-reads that path |

The list reads only the first 64 KB of each file, where the head is, so a large view is not loaded to show its title. A symlink under `artefacts/` is skipped, and a read follows the same project confinement as notes.
