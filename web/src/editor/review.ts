import type { Node as ProseNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { type Editor, Extension } from "@tiptap/react";
import { advanceBaseline, diffBlocks, type Hunk } from "./review-diff";

/** The note's text from before the agent's edits, one markdown string per top-level block. */
// `advanced`: the user's own edit moved the baseline, so the core should store the new one.
type Baseline = { before: string[] | undefined; advanced?: boolean };
const baselineKey = new PluginKey<Baseline>("review");

// A node never changes, so its markdown is serialized once.
const blockCache = new WeakMap<ProseNode, string>();

function blockText(editor: Editor, block: ProseNode) {
  let text = blockCache.get(block);
  if (text === undefined) {
    text = editor.markdown?.serialize({ type: "doc", content: [block.toJSON()] }).trim() ?? "";
    blockCache.set(block, text);
  }
  return text;
}

function blocksOf(doc: ProseNode) {
  const blocks: ProseNode[] = [];
  doc.forEach((block) => {
    blocks.push(block);
  });
  return blocks;
}

/** Document position where each top-level block starts, plus the end of the last one. */
function blockStarts(blocks: ProseNode[]) {
  const starts = [0];
  for (const block of blocks) starts.push(starts[starts.length - 1] + block.nodeSize);
  return starts;
}

/** Hands the editor the note body from before the agent's edits, or `undefined` to clear the marks. */
export function setReviewBaseline(editor: Editor, body: string | undefined) {
  const { state, view } = editor;
  const before =
    body === undefined
      ? undefined
      : blocksOf(state.schema.nodeFromJSON(editor.markdown?.parse(body))).map((block) =>
          blockText(editor, block),
        );
  view.dispatch(state.tr.setMeta(baselineKey, { before }));
}

export type ReviewOptions = {
  // The text still unreviewed after a keep or revert, or `undefined` once every block is resolved.
  onResolve: (unreviewed: string | undefined) => void;
};

/** Marks blocks that differ from the pre-agent text. Each stretch gets keep and revert. */
export const Review = Extension.create<ReviewOptions>({
  name: "review",

  addOptions: () => ({ onResolve: () => {} }),

  addProseMirrorPlugins() {
    const { editor } = this;
    const { onResolve } = this.options;

    // Keep adopts the current blocks as the new baseline. Revert puts the old blocks back in the note.
    function resolve(view: EditorView, hunk: Hunk, before: string[], action: "keep" | "revert") {
      const blocks = blocksOf(view.state.doc);
      const starts = blockStarts(blocks);
      const [start, end] = [starts[hunk.newFrom], starts[hunk.newTo]];
      let tr = view.state.tr;
      let unreviewed = before;
      if (action === "keep") {
        unreviewed = [
          ...before.slice(0, hunk.oldFrom),
          ...blocks.slice(hunk.newFrom, hunk.newTo).map((block) => blockText(editor, block)),
          ...before.slice(hunk.oldTo),
        ];
        tr = tr.setMeta(baselineKey, { before: unreviewed });
      } else {
        const old = before.slice(hunk.oldFrom, hunk.oldTo).join("\n\n");
        const restored = old ? (editor.markdown?.parse(old).content ?? []) : [];
        tr = tr.replaceWith(
          start,
          end,
          restored.map((json) => view.state.schema.nodeFromJSON(json)),
        );
      }
      view.dispatch(tr);
      const remaining = diffBlocks(
        unreviewed,
        blocksOf(view.state.doc).map((block) => blockText(editor, block)),
      );
      onResolve(remaining.length > 0 ? unreviewed.join("\n\n") : undefined);
    }

    return [
      new Plugin<Baseline>({
        key: baselineKey,
        state: {
          init: () => ({ before: undefined }),
          apply(tr, baseline, oldState, newState) {
            const set: Baseline | undefined = tr.getMeta(baselineKey);
            if (set) return set;
            // An agent reload (setContent without update) is not the user's edit; every other doc change is.
            if (!baseline.before || !tr.docChanged || tr.getMeta("preventUpdate")) return baseline;
            const texts = (doc: ProseNode) => blocksOf(doc).map((block) => blockText(editor, block));
            const before = advanceBaseline(baseline.before, texts(oldState.doc), texts(newState.doc));
            // Most edits touch agent-changed blocks or none: keep the same baseline, so nothing is re-saved.
            const moved = before.some((block, index) => block !== baseline.before?.[index]);
            return moved || before.length !== baseline.before.length ? { before, advanced: true } : baseline;
          },
        },
        view: () => ({
          update(view, previous) {
            const now = baselineKey.getState(view.state);
            if (!now?.advanced || now.before === baselineKey.getState(previous)?.before) return;
            const blocks = blocksOf(view.state.doc).map((block) => blockText(editor, block));
            const remaining = diffBlocks(now.before ?? [], blocks);
            onResolve(remaining.length > 0 ? now.before?.join("\n\n") : undefined);
          },
        }),
        props: {
          decorations(state) {
            const before = baselineKey.getState(state)?.before;
            if (!before) return null;
            const blocks = blocksOf(state.doc);
            const hunks = diffBlocks(
              before,
              blocks.map((block) => blockText(editor, block)),
            );
            const starts = blockStarts(blocks);

            return DecorationSet.create(
              state.doc,
              hunks.flatMap((hunk) => {
                const marks = blocks.slice(hunk.newFrom, hunk.newTo).map((block, index) =>
                  Decoration.node(
                    starts[hunk.newFrom + index],
                    starts[hunk.newFrom + index] + block.nodeSize,
                    {
                      class: "review-changed",
                    },
                  ),
                );
                const old = before.slice(hunk.oldFrom, hunk.oldTo).join("\n\n");
                const bar = Decoration.widget(
                  starts[hunk.newFrom],
                  (view) => reviewBar(hunk, old, (action) => resolve(view, hunk, before, action)),
                  { side: -1, key: `${hunk.newFrom}:${hunk.newTo}:${old}` },
                );
                return [bar, ...marks];
              }),
            );
          },
        },
      }),
    ];
  },
});

/** The label and actions above a changed stretch. Hovering shows the old text. */
function reviewBar(hunk: Hunk, old: string, act: (action: "keep" | "revert") => void) {
  const anchor = document.createElement("div");
  anchor.className = "review-anchor";
  anchor.contentEditable = "false";
  const bar = anchor.appendChild(document.createElement("div"));
  bar.className = "review-bar";
  bar.append(old === "" ? "added" : hunk.newFrom === hunk.newTo ? "removed" : "changed");

  for (const action of ["keep", "revert"] as const) {
    const button = bar.appendChild(document.createElement("button"));
    button.type = "button";
    button.textContent = action;
    // Stay out of the editor's selection handling; the click does the work.
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => act(action));
  }

  if (old) bar.appendChild(document.createElement("pre")).textContent = old;
  return anchor;
}
