/** Lilac commit messages: one short subject, then git trailers. The user is never asked to commit. */

const TRAILER = /^([A-Za-z0-9-]+):[ \t]*(.*)$/;

/** Subject lines stay within the usual git limit so `git log` stays readable. */
export const SUBJECT_MAX = 72;

export type CommitFields = {
  subject: string;
  question?: string;
  task?: string;
  finding?: string;
  agent?: string;
  session?: string;
  run?: string;
  status?: string;
};

/** `Turn: fit gamma` clipped to {@link SUBJECT_MAX}, or `Turn` when the prompt was empty. */
export function commitSubject(label: string, text: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  const full = one ? `${label}${one}` : label.replace(/:\s*$/, "");
  if (full.length <= SUBJECT_MAX) return full;
  return `${full.slice(0, SUBJECT_MAX - 3)}...`;
}

/**
 * The lilac commit format. Trailers follow a blank line, in a fixed order, so
 * `git interpret-trailers` and `git log` can read the question without opening a file.
 */
export function formatCommit(fields: CommitFields): string {
  const subject = fields.subject.replace(/[\r\n]+/g, " ").trim();
  if (!subject) throw new Error("A commit needs a subject");
  const trailers: string[] = [];
  const add = (key: string, value: string | undefined) => {
    if (!value) return;
    const one = value.replace(/[\r\n]+/g, " ").trim();
    if (one) trailers.push(`${key}: ${one}`);
  };
  // Order is the spec. Omit a trailer that does not apply to this commit.
  add("Question", fields.question);
  add("Task", fields.task);
  add("Finding", fields.finding);
  add("Agent", fields.agent);
  add("Session", fields.session);
  add("Run", fields.run);
  add("Status", fields.status);
  return `${subject}\n\n${trailers.join("\n")}\n`;
}

/** Subject plus the trailer block at the end of a message. */
export function parseCommit(message: string): { subject: string; trailers: Record<string, string> } {
  const lines = message.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
  const trailerLines: string[] = [];
  while (lines.length) {
    const line = lines[lines.length - 1] ?? "";
    if (line === "") {
      if (trailerLines.length) {
        lines.pop();
        break;
      }
      lines.pop();
      continue;
    }
    if (!TRAILER.test(line)) break;
    trailerLines.unshift(lines.pop() ?? "");
  }
  return { subject: lines[0] ?? "", trailers: trailerMap(trailerLines) };
}

/** Trailers from a commit body (`git log %b`), which is everything after the subject. */
export function parseTrailers(body: string): Record<string, string> {
  const lines = body.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
  const trailerLines: string[] = [];
  while (lines.length) {
    const line = lines[lines.length - 1] ?? "";
    if (line === "") {
      if (trailerLines.length) break;
      lines.pop();
      continue;
    }
    if (!TRAILER.test(line)) break;
    trailerLines.unshift(lines.pop() ?? "");
  }
  return trailerMap(trailerLines);
}

function trailerMap(lines: string[]): Record<string, string> {
  const trailers: Record<string, string> = {};
  for (const line of lines) {
    const match = TRAILER.exec(line);
    if (match?.[1]) trailers[match[1]] = match[2] ?? "";
  }
  return trailers;
}
