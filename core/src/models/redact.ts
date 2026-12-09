/** Keys must never reach the trace, the UI, or a log. This scrubs text that might carry one. */

// Shapes of the keys lilac handles: OpenRouter (`sk-or-v1-...`), Anthropic (`sk-ant-...`), OpenAI (`sk-proj-...`),
// GitHub tokens (`ghp_...`), and a bearer header.
const KEY_SHAPES =
  /sk-(?:or|ant|proj)-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._~+/=-]{16,}/g;

export const REDACTED = "[redacted]";

/** Replace every key-shaped string, and every exact secret the core knows, in any JSON value. */
export function redact<T>(value: T, secrets: Iterable<string> = []): T {
  let text = JSON.stringify(value);
  if (text === undefined) return value;
  const before = text;
  text = text.replace(KEY_SHAPES, REDACTED);
  // Env assignments and auth headers. The name stays, so a log still says which variable it was.
  text = text.replace(
    /([A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)[A-Z0-9_]*=)([^"\\\s]+)/g,
    `$1${REDACTED}`,
  );
  text = text.replace(/(Authorization:\s*)([^"\\\s]+)/gi, `$1${REDACTED}`);
  // Exact secrets catch keys with an unusual shape. Very short ones would shred ordinary text.
  for (const secret of secrets)
    if (secret.length >= 8) text = text.split(JSON.stringify(secret).slice(1, -1)).join(REDACTED);
  return text === before ? value : JSON.parse(text);
}
