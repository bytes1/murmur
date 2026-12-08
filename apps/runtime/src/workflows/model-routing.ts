import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { wrapLanguageModel } from "ai";

const providers = {
  google: { key: "GOOGLE_GENERATIVE_AI_API_KEY", model: "gemini-3.5-flash-lite" },
  openai: { key: "OPENAI_API_KEY", model: "gpt-5-mini" },
  xai: { key: "XAI_API_KEY", model: "grok-4.7" },
  groq: { key: "GROQ_API_KEY", model: "openai/gpt-oss-20b" },
  openrouter: { key: "OPENROUTER_API_KEY", model: "openrouter/free" },
} as const;

type Provider = keyof typeof providers;
export type ModelRole = "sage" | "atlas" | "trading" | "oracle";
type Route = { provider: Provider; model: string; key: string };
const modelPattern = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/;

export function parseModelRouting(env: Record<string, string | undefined>) {
  function provider(value: string, variable: string): Provider {
    if (!Object.hasOwn(providers, value)) throw new Error(`Invalid ${variable}.`);
    return value as Provider;
  }
  function model(value: string, variable: string) {
    if (!modelPattern.test(value)) throw new Error(`Invalid ${variable}.`);
    return value;
  }
  const aiProvider = provider(env.AI_PROVIDER?.trim() || "google", "AI_PROVIDER");
  const targets = Object.fromEntries(Object.entries(providers).map(([name, defaults]) => {
    const variable = `AI_${name.toUpperCase()}_MODEL`;
    const selected = env[variable]?.trim() || defaults.model;
    return [name, { provider: name, model: model(selected, variable), key: env[defaults.key]?.trim() || "" }];
  })) as Record<Provider, Route>;
  if (env.AI_MODEL?.trim()) targets[aiProvider].model = model(env.AI_MODEL.trim(), "AI_MODEL");
  const fallbacks = (env.AI_FALLBACK_PROVIDERS ?? "").split(",").map((entry) => entry.trim()).filter(Boolean)
    .map((entry) => provider(entry, "AI_FALLBACK_PROVIDERS"));
  const routes = (role: ModelRole) => {
    const variable = `AI_${role.toUpperCase()}_PROVIDER`;
    const primary = env[variable]?.trim() ? provider(env[variable].trim(), variable) : aiProvider;
    return [...new Set([primary, ...fallbacks])].map((name) => targets[name]).filter((entry) => entry.key).slice(0, 3);
  };
  return { aiProvider, aiModel: targets[aiProvider].model, aiKey: targets[aiProvider].key || null,
    aiRoutes: { sage: routes("sage"), atlas: routes("atlas"), trading: routes("trading"), oracle: routes("oracle") } };
}

const compatibleUrls = {
  xai: "https://api.x.ai/v1",
  groq: "https://api.groq.com/openai/v1",
  openrouter: "https://openrouter.ai/api/v1",
} as const;

function languageModel(target: Route, request: typeof fetch) {
  if (target.provider === "google") {
    return createGoogleGenerativeAI({ apiKey: target.key, fetch: request })(target.model);
  }
  if (target.provider === "openai") return createOpenAI({ apiKey: target.key, fetch: request })(target.model);
  const compatible = createOpenAI({ apiKey: target.key, name: target.provider, baseURL: compatibleUrls[target.provider],
    fetch: target.provider === "openrouter" ? (url, init) => {
      if (typeof init?.body !== "string") return request(url, init);
      const body = JSON.parse(init.body);
      return request(url, { ...init, body: JSON.stringify({ ...body,
        provider: { require_parameters: true } }) });
    } : target.provider === "groq" && target.model.startsWith("openai/gpt-oss") ? (url, init) => {
      if (typeof init?.body !== "string") return request(url, init);
      const body = JSON.parse(init.body);
      return request(url, { ...init, body: JSON.stringify({ ...body,
        reasoning_effort: "low" }) });
    } : request });
  return compatible.chat(target.model);
}

function isCredentialError(error: unknown) {
  if (!error || typeof error !== "object" || !("statusCode" in error)) return false;
  const status = Number(error.statusCode);
  return status === 401 || status === 403;
}

function temporary(error: unknown) {
  if (error instanceof TypeError) return true;
  if (!error || typeof error !== "object") return false;
  if ("name" in error && ["TimeoutError", "AbortError"].includes(String(error.name))) return true;
  if (!("statusCode" in error)) return false;
  const status = Number(error.statusCode);
  return [408, 429].includes(status) || status >= 500;
}

function providerFailure(error: unknown, timedOut: boolean) {
  const statusCode = error && typeof error === "object" && "statusCode" in error && typeof error.statusCode === "number"
    ? error.statusCode : undefined;
  const code = timedOut ? "AI_PROVIDER_TIMEOUT"
    : statusCode === 429 ? "AI_PROVIDER_QUOTA"
    : statusCode === 401 || statusCode === 403 ? "AI_PROVIDER_AUTH"
    : temporary(error) ? "AI_PROVIDER_UNAVAILABLE" : "AI_PROVIDER_RESPONSE_FAILED";
  return Object.assign(new Error(code), { statusCode });
}

function hasUsableJsonText(result: { content?: ReadonlyArray<{ type?: string; text?: string }> }): boolean {
  return Boolean(
    result.content?.some(
      (part) => part.type === "text" && typeof part.text === "string" && part.text.trim().length > 0,
    ),
  );
}

export function routedLanguageModel(routes: readonly Route[], request: typeof fetch = fetch) {
  const models = routes.map((route) => ({ route, model: languageModel(route, request) }));
  const first = models[0];
  if (!first) return null;
  return wrapLanguageModel({
    model: first.model,
    middleware: {
      specificationVersion: "v3",
      async wrapGenerate({ params }) {
        for (const [index, { model, route }] of models.entries()) {
          const timeout = AbortSignal.timeout(8_000);
          try {
            const result = await model.doGenerate({ ...params,
              abortSignal: params.abortSignal ? AbortSignal.any([params.abortSignal, timeout]) : timeout });
            if (
              params.responseFormat?.type === "json" &&
              !hasUsableJsonText(result) &&
              index < models.length - 1
            ) {
              continue;
            }
            return { ...result, providerMetadata: { ...result.providerMetadata,
              murmur: { model: `${route.provider}/${result.response?.modelId ?? route.model}` } } };
          } catch (error) {
            if (params.abortSignal?.aborted) throw params.abortSignal.reason;
            if (isCredentialError(error) || index === models.length - 1) {
              throw providerFailure(error, timeout.aborted);
            }
          }
        }
        throw new Error("AI_PROVIDER_UNAVAILABLE");
      },
    },
  });
}
