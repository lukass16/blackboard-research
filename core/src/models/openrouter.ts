/**
 * OpenRouter: an OpenAI-compatible gateway to many open and closed models, with a per-key spend limit.
 * https://openrouter.ai/docs. This file is the one place lilac talks to it from the core.
 */

export const OPENROUTER_HOST = "openrouter.ai";
export const OPENROUTER_KEY_ENV = "OPENROUTER_API_KEY";

/** The API root. `OPENROUTER_BASE_URL` points it at another gateway, or at a local fake in tests. */
export function openRouterBase(env = process.env) {
  return (env.OPENROUTER_BASE_URL || `https://${OPENROUTER_HOST}/api/v1`).replace(/\/+$/, "");
}

/** Open-weight coding models worth trying first. Ids that leave the live catalog are skipped. */
export const RECOMMENDED_MODELS = [
  "qwen/qwen3-coder",
  "deepseek/deepseek-v3.2",
  "moonshotai/kimi-k2.5",
  "z-ai/glm-4.7",
  "minimax/minimax-m2.5",
  "openai/gpt-oss-120b",
];

/** One row of the catalog. Prices are USD per million tokens. */
export type CatalogModel = {
  id: string;
  name: string;
  contextLength: number;
  inputUsdPerM: number;
  outputUsdPerM: number;
};

type RawModel = {
  id: string;
  name?: string;
  context_length?: number;
  // OpenRouter prices are USD per token, as strings.
  pricing?: { prompt?: string; completion?: string };
};

/** Fetch the public models API (no key needed) and keep the recommended ones, in recommended order. */
export async function fetchCatalog(
  base = openRouterBase(),
  ids = RECOMMENDED_MODELS,
): Promise<CatalogModel[]> {
  const response = await fetch(`${base}/models`);
  if (!response.ok) throw new Error(`OpenRouter models: HTTP ${response.status}`);
  const { data } = (await response.json()) as { data: RawModel[] };
  const byId = new Map(data.map((model) => [model.id, model]));
  return ids.flatMap((id) => {
    const model = byId.get(id);
    if (!model) return [];
    return {
      id,
      name: model.name ?? id,
      contextLength: model.context_length ?? 0,
      inputUsdPerM: Number(model.pricing?.prompt ?? 0) * 1e6,
      outputUsdPerM: Number(model.pricing?.completion ?? 0) * 1e6,
    };
  });
}

/** What `GET /key` says about a key. `usage` is credits (USD) spent on it, all time. */
export type KeyInfo = { usage: number; limit: number | null; limitRemaining: number | null };

export async function fetchKeyInfo(key: string, base = openRouterBase()): Promise<KeyInfo> {
  const response = await fetch(`${base}/key`, { headers: { authorization: `Bearer ${key}` } });
  if (!response.ok) throw new Error(`OpenRouter key: HTTP ${response.status}`);
  const { data } = (await response.json()) as {
    data: { usage: number; limit: number | null; limit_remaining: number | null };
  };
  return { usage: data.usage, limit: data.limit, limitRemaining: data.limit_remaining };
}
