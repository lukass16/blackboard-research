import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/** One recorded request, so a test can assert on the auth header and body that reached the gateway. */
export type FakeRequest = { method: string; url: string; authorization?: string; body: unknown };

/** A stand-in for OpenRouter: the models list, the key endpoint, and OpenAI-style chat completions. */
export type FakeOpenRouter = {
  /** The base URL clients use in place of `https://openrouter.ai/api/v1`. */
  baseUrl: string;
  requests: FakeRequest[];
  /** Credits the fake key reports as used. Each chat completion adds `costPerChat`. */
  usage: number;
  close: () => Promise<void>;
};

const MODELS = [
  {
    id: "qwen/qwen3-coder",
    name: "Qwen: Qwen3 Coder",
    context_length: 262144,
    pricing: { prompt: "0.0000003", completion: "0.000001" },
  },
  {
    id: "openai/gpt-oss-120b",
    name: "OpenAI: gpt-oss-120b",
    context_length: 131072,
    pricing: { prompt: "0.000000037", completion: "0.00000017" },
  },
  {
    id: "acme/closed-model",
    name: "Acme: Closed",
    context_length: 8000,
    pricing: { prompt: "0.00001", completion: "0.00003" },
  },
];

/** Start the fake on a free local port. `reply` is the assistant text every chat completion streams. */
export async function startFakeOpenRouter({
  reply = "hello from the fake gateway",
  costPerChat = 0.01,
  key = "sk-or-v1-fake",
}: {
  reply?: string;
  costPerChat?: number;
  key?: string;
} = {}): Promise<FakeOpenRouter> {
  const fake: FakeOpenRouter = { baseUrl: "", requests: [], usage: 1, close: async () => {} };
  const server: Server = createServer(async (req, res) => {
    const body = await readJson(req);
    const url = req.url ?? "";
    fake.requests.push({ method: req.method ?? "", url, authorization: req.headers.authorization, body });

    const json = (status: number, value: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };
    if (url.endsWith("/models")) return json(200, { data: MODELS });
    // Like the real gateway, the key endpoint and chat both need the right bearer token.
    if (req.headers.authorization !== `Bearer ${key}`)
      return json(401, { error: { message: "No auth", code: 401 } });
    if (url.endsWith("/key")) {
      return json(200, {
        data: { label: "fake", limit: 5, limit_remaining: 5 - fake.usage, usage: fake.usage },
      });
    }
    if (url.endsWith("/chat/completions")) {
      fake.usage += costPerChat;
      return streamChat(res, reply);
    }
    json(404, { error: { message: `no route ${url}`, code: 404 } });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  fake.baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  fake.close = () => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(() => resolve()));
  };
  return fake;
}

async function readJson(req: IncomingMessage) {
  let text = "";
  for await (const chunk of req) text += chunk;
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return text;
  }
}

/** An OpenAI-compatible server-sent-event stream: the reply in one delta, then a stop and usage. */
function streamChat(res: import("node:http").ServerResponse, reply: string) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const chunk = (delta: object, finish: string | null = null, extra: object = {}) =>
    `data: ${JSON.stringify({
      id: "gen-fake",
      object: "chat.completion.chunk",
      created: 0,
      model: "fake",
      choices: [{ index: 0, delta, finish_reason: finish }],
      ...extra,
    })}\n\n`;
  res.write(chunk({ role: "assistant", content: "" }));
  res.write(chunk({ content: reply }));
  res.write(chunk({}, "stop", { usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }));
  res.end("data: [DONE]\n\n");
}
