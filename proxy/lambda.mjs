import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { arxivAbstract, arxivIdFrom, complete, MODEL, messagesFrom, taskFrom } from "./chat.mjs";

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
  const path = event.rawPath ?? event.requestContext?.http?.path ?? "";
  if (method === "GET" && (path === "/paper" || path.endsWith("/paper"))) {
    try {
      const id = arxivIdFrom(new URLSearchParams(event.rawQueryString ?? "").get("id") ?? "");
      if (!id) return response(400, { error: "Send an arXiv id" });
      const xml = await fetch(`https://export.arxiv.org/api/query?id_list=${encodeURIComponent(id)}`).then(
        (result) => result.text(),
      );
      const paper = arxivAbstract(xml);
      if (!paper) return response(404, { error: "That arXiv id has no abstract" });
      return response(200, paper);
    } catch {
      return response(502, { error: "Could not reach arXiv" });
    }
  }
  if (method === "GET") return response(200, { ok: true, model: MODEL });
  if (method !== "POST") return response(405, { error: "POST only" });
  try {
    const body = JSON.parse(event.body ?? "{}");
    const messages = messagesFrom(body);
    const headers = event.headers ?? {};
    const preview = Object.entries(headers).some(
      ([name, value]) => name.toLowerCase() === "x-blackboard-preview" && String(value) === "1",
    );
    const text = await complete({
      messages,
      key: await runtimeKey(),
      artefacts: preview,
      task: taskFrom(body),
    });
    return response(200, { text });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Blackboard could not reply";
    const status = message === "Blackboard could not reply" ? 502 : 400;
    return response(status, { error: message });
  }
}
