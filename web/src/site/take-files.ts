/** A file the public agent wrote into its reply. The app saves it and the chat keeps the path. */
export type WrittenFile = { path: string; body: string };

const FILE_TAG = /<blackboard-file path="([^"]*)">([\s\S]*?)<\/blackboard-file>/gi;

/** A project-relative path the viewer can open. Anything that could leave the project is refused. */
export function safeProjectPath(path: string): string | undefined {
  const trimmed = path.trim().replace(/^\.\//, "");
  if (!trimmed || trimmed.startsWith("/") || trimmed.includes("\\") || trimmed.split("/").includes(".."))
    return undefined;
  if (!/^[A-Za-z0-9._/-]+$/.test(trimmed)) return undefined;
  return trimmed;
}

/** An HTML artefact the viewer lists: `artefacts/<name>.html` or `.lilac/views/<name>.html`. */
export function isWrittenArtefact(path: string): boolean {
  return /^artefacts\/[^/]+\.html$/i.test(path) || /^\.lilac\/views\/[^/]+\.html$/i.test(path);
}

/**
 * Pull files out of an agent reply. The chat text keeps the words and each saved path, not the file body.
 * A path that is not a project path is dropped with its body.
 */
export function takeProjectFiles(reply: string): { text: string; files: WrittenFile[] } {
  const files: WrittenFile[] = [];
  const stripped = reply
    .replace(FILE_TAG, (_match, rawPath: string, body: string) => {
      const path = safeProjectPath(rawPath);
      if (!path) return "";
      files.push({ path, body: body.replace(/^\n/, "").replace(/\s+$/, "") });
      return "";
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const missing = files.filter((file) => !stripped.includes(file.path)).map((file) => file.path);
  const text = missing.length === 0 ? stripped : `${stripped}${stripped ? "\n\n" : ""}${missing.join("\n")}`;
  return { text, files };
}
