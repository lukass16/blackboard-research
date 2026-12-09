import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { complete, MODEL, messagesFrom } from "./chat.mjs";

const secrets = new SecretsManagerClient({});
let keyPromise;

function runtimeKey() {
  const id = process.env.SECRET_ID;
  if (!id) throw new Error("OpenRouter key is not configured");
  keyPromise ??= secrets.send(new GetSecretValueCommand({ SecretId: id })).then((result) => {
    const parsed = JSON.parse(result.SecretString ?? "{}");
    const key = parsed.OPENROUTER_API_KEY;
    if (typeof key !== "string" || !key) throw new Error("OpenRouter key is not configured");
    return key;
  });
  return keyPromise;
}

function response(statusCode, body) {
  return {
    statusCode,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

/** Function URL handler. The key is loaded from Secrets Manager and never written to the response or logs. */
export async function handler(event) {
  const method = event.requestContext?.http?.method ?? "GET";
  if (method === "GET") return response(200, { ok: true, model: MODEL });
  if (method !== "POST") return response(405, { error: "POST only" });
  try {
    const messages = messagesFrom(JSON.parse(event.body ?? "{}"));
    const headers = event.headers ?? {};
    const preview = Object.entries(headers).some(
      ([name, value]) => name.toLowerCase() === "x-blackboard-preview" && String(value) === "1",
    );
    const text = await complete({ messages, key: await runtimeKey(), artefacts: preview });
    return response(200, { text });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Blackboard could not reply";
    const status = message === "Blackboard could not reply" ? 502 : 400;
    return response(status, { error: message });
  }
}
