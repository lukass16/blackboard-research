import type { ILink, ILinkProvider, Terminal } from "@xterm/xterm";

// Project-relative paths and obvious file paths (not URLs).
const PATH = /(?:^|[\s'"([{])(~\/[\w./-]+|(?:[\w.-]+\/)+[\w.-]+|[\w.-]+\.[\w]{1,8})(?=[\s'")\]},:;]|$)/g;

/** Click a path in scrollback to open that file in the workspace. */
export function registerTerminalPathLinks(term: Terminal, openFile: (path: string) => void): () => void {
  const provider: ILinkProvider = {
    provideLinks(y, callback) {
      const line = term.buffer.active.getLine(y - 1)?.translateToString(true);
      if (!line) {
        callback(undefined);
        return;
      }
      const links: ILink[] = [];
      for (const match of line.matchAll(PATH)) {
        const text = match[1];
        if (/^https?:\/\//i.test(text)) continue;
        const index = match.index ?? 0;
        const start = index + match[0].indexOf(text);
        const range = {
          start: { x: start + 1, y },
          end: { x: start + text.length, y },
        };
        links.push({
          text,
          range,
          activate: () => {
            const path = text.startsWith("~/") ? text.slice(2) : text.replace(/^\.\//, "");
            if (path.includes("..")) return;
            openFile(path);
          },
        });
      }
      callback(links.length > 0 ? links : undefined);
    },
  };
  return term.registerLinkProvider(provider).dispose;
}
