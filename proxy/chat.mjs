/**
 * The OpenCode path to OpenRouter: chat completions for one cheap Qwen model.
 * OpenCode names that model `openrouter/<id>` and sends these headers. The key is an argument,
 * never a default, and this module does not log it.
 */

export const MODEL = "qwen/qwen3.7-flash";
export const OPENCODE_MODEL = `openrouter/${MODEL}`;

const BASE = "https://openrouter.ai/api/v1";
const KEY_PATTERN = /sk-or-[A-Za-z0-9_-]+/g;

/** Drop anything shaped like an OpenRouter key before it is stored, logged, or forwarded. */
export function redactSecrets(text) {
  return text.replace(KEY_PATTERN, "[redacted]");
}

/**
 * The messages OpenCode would send. Roles are only user and assistant. Extra fields are ignored,
 * so a client cannot pass a key through.
 */
export function messagesFrom(body) {
  if (!body || typeof body !== "object" || !Array.isArray(body.messages)) {
    throw new Error("Send a messages list");
  }
  if (body.messages.length === 0 || body.messages.length > 20) {
    throw new Error("Send between 1 and 20 messages");
  }
  return body.messages.map((message) => {
    const role = message?.role === "assistant" ? "assistant" : message?.role === "user" ? "user" : "";
    const content = typeof message?.content === "string" ? redactSecrets(message.content).trim() : "";
    if (!role || !content || content.length > 4000)
      throw new Error("Each message needs a short role and text");
    return { role, content };
  });
}

/** One completion. `key` is read by the caller from the runtime secret and is not returned. */
export async function complete({ messages, key, fetch: fetchImpl = fetch, base = BASE }) {
  if (!key) throw new Error("OpenRouter key is not configured");
  const response = await fetchImpl(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
      "http-referer": "https://opencode.ai/",
      "x-title": "opencode",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 800,
      messages: [
        {
          role: "system",
          content: "You are OpenCode, the assistant in Blackboard. Answer directly, in plain language.",
        },
        ...messages,
      ],
    }),
  });
  if (!response.ok) throw new Error("OpenCode could not reply");
  const payload = await response.json();
  const text = payload?.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) throw new Error("OpenCode could not reply");
  return redactSecrets(text).trim();
}
