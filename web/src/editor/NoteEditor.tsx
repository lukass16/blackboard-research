import { joinNote, splitFrontmatter, splitNote } from "@lilac/core/frontmatter";
import { EditorContent, useEditor } from "@tiptap/react";
import "katex/dist/katex.min.css";
import { useEffect, useRef } from "react";
import { noteExtensions } from "./extensions";
import "./note.css";
import { Review, setReviewBaseline } from "./review";

/** Linking metadata, shown but not edited. The file keeps the original YAML bytes. */
function FrontmatterStrip({ source }: { source: string }) {
  const lines = source.split("\n").filter((line) => line !== "" && line !== "---");
  if (lines.length === 0) return null;
  return <p className="frontmatter">{lines.join(" · ")}</p>;
}

/**
 * The note: a Notion-style page. Text and math are edited in place; HTML blocks drag like images.
 * `reviewBefore` is the note as it stood before an agent's edits: blocks that differ are marked.
 */
export function NoteEditor({
  markdown,
  onChange,
  reviewBefore,
  onReview,
  editable = true,
}: {
  markdown: string;
  onChange: (markdown: string) => void;
  reviewBefore?: string;
  // After a keep or revert: the note text still unreviewed, or undefined when all blocks are resolved.
  onReview?: (unreviewed: string | undefined) => void;
  editable?: boolean;
}) {
  const note = splitNote(markdown);
  // The header stays outside ProseMirror, so a save can put the same bytes back.
  const prefixRef = useRef(note.prefix);
  prefixRef.current = note.prefix;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const initialBody = useRef(note.body);
  const onReviewRef = useRef(onReview);
  onReviewRef.current = onReview;

  const editor = useEditor({
    extensions: [
      ...noteExtensions,
      Review.configure({
        onResolve: (body) =>
          onReviewRef.current?.(body === undefined ? undefined : joinNote(prefixRef.current, body)),
      }),
    ],
    content: initialBody.current,
    contentType: "markdown",
    editable,
    onUpdate: ({ editor }) => {
      if (!editable) return;
      onChangeRef.current(joinNote(prefixRef.current, editor.getMarkdown()));
    },
  });

  // An agent write replaces the page when the file on disk differs from the editor.
  useEffect(() => {
    if (!editor) return;
    const next = splitNote(markdown);
    if (joinNote(next.prefix, editor.getMarkdown()) === markdown) return;
    editor.commands.setContent(next.body, { contentType: "markdown", emitUpdate: false });
  }, [editor, markdown]);

  useEffect(() => {
    if (editor)
      setReviewBaseline(editor, reviewBefore === undefined ? undefined : splitNote(reviewBefore).body);
  }, [editor, reviewBefore]);

  const frontmatter = splitFrontmatter(markdown).frontmatter;
  return (
    <div className="note">
      {frontmatter ? <FrontmatterStrip source={frontmatter} /> : null}
      <EditorContent editor={editor} />
    </div>
  );
}
