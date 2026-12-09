import { appendFileSync, mkdirSync, renameSync, statSync, unlinkSync } from "node:fs";
import path from "node:path";

/**
 * A copy of the core's own stderr, beside the trace (`core.stderr.log`). Harness stderr is written here too,
 * because the session pipes it through. Rotated files are `core.stderr.log.1` and up. Keys are scrubbed first.
 */

const MAX_BYTES = 1_000_000;
const KEEP = 3;

export function captureStderr(
  file: string,
  redact: (text: string) => string,
  maxBytes = MAX_BYTES,
): () => void {
  mkdirSync(path.dirname(file), { recursive: true });
  let bytes = size(file);
  const original = process.stderr.write.bind(process.stderr);

  const rotate = () => {
    // .2 <- .1 <- the live file. The oldest segment is dropped.
    for (let index = KEEP - 1; index >= 1; index--) {
      const from = index === 1 ? file : `${file}.${index - 1}`;
      const to = `${file}.${index}`;
      try {
        unlinkSync(to);
      } catch {}
      try {
        renameSync(from, to);
      } catch {}
    }
    bytes = 0;
  };

  const write = (
    chunk: string | Uint8Array,
    encoding?: BufferEncoding,
    done?: (error?: Error | null) => void,
  ) => {
    try {
      const text = redact(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString());
      const next = Buffer.byteLength(text);
      // The line that crosses the cap starts the fresh file. What came before is the rotated segment.
      if (bytes > 0 && bytes + next > maxBytes) rotate();
      appendFileSync(file, text);
      bytes += next;
    } catch {
      // A log that cannot be written must not swallow the real stderr line.
    }
    return original(chunk, encoding as BufferEncoding, done);
  };
  process.stderr.write = write as typeof process.stderr.write;

  return () => {
    process.stderr.write = original;
  };
}

function size(file: string) {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
}
