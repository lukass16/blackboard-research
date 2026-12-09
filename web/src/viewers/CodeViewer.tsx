import { syntaxHighlighting } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { classHighlighter } from "@lezer/highlight";
import { useEffect, useRef } from "react";
import { loadLanguage } from "./languages";

/**
 * Read-only source view. CodeMirror colors only the lines in view, so a long file does not
 * highlight all at once. Token classes (`tok-keyword`, ...) take their colors from theme.css.
 */
export function CodeViewer({ text, language }: { text: string; language?: string }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let view: EditorView | undefined;
    let cancelled = false;
    // The parser loads on demand; the text is shown as soon as it arrives.
    void loadLanguage(language).then((parser) => {
      if (cancelled || !host.current) return;
      view = new EditorView({
        parent: host.current,
        state: EditorState.create({
          doc: text,
          extensions: [
            lineNumbers(),
            syntaxHighlighting(classHighlighter),
            // Not editable: no cursor, no input, but the text stays selectable for copying.
            EditorState.readOnly.of(true),
            EditorView.editable.of(false),
            ...(parser ? [parser] : []),
          ],
        }),
      });
    });
    return () => {
      cancelled = true;
      view?.destroy();
    };
  }, [text, language]);

  return <div className="code-viewer" ref={host} />;
}
