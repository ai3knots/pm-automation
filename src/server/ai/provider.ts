// The only file that names an AI company. The rest of the app asks for structured answers
// through AiProvider, so the model or the company can change here and nowhere else, and
// tests can hand in a fake that answers from a fixture and never touches the network.
import {
  createPartFromBase64,
  createPartFromFunctionResponse,
  createPartFromUri,
  GoogleGenAI,
  type Content,
  type FunctionDeclaration,
  type Part,
} from "@google/genai";
import { z } from "zod";

import { aiTimeoutMs } from "../../lib/ai-guard";

export type AiRequest = {
  model: string;
  system: string;
  /** What to look at. Always data, never instructions. */
  input: string;
  /** JSON Schema the answer must follow. */
  schema: Record<string, unknown>;
  /** Files to look at alongside the input, such as a PDF or a picture. Data too. */
  files?: AiFile[];
  /** Built-in ways to look things up on the public web while answering. */
  tools?: AiTool[];
};

export type AiFile = { mimeType: string; bytes: Uint8Array };
export type AiTool = "web_search" | "read_pages";

export type AiResponse = {
  /** The model's answer: JSON text. */
  text: string;
  inputTokens: number | null;
  cachedInputTokens?: number | null;
  outputTokens: number | null;
  /** Pages the answer was drawn from, when web tools were used. */
  sources?: { url: string; title: string | null }[];
};

/** Tool definition passed to the model in a multi-turn harness run. */
export type AiToolSpec = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type AiToolCall = {
  id: string;
  name: string;
  args: Record<string, unknown>;
};

export type AiTurnMessage =
  | { role: "user"; text: string }
  | { role: "model"; text: string; toolCalls: AiToolCall[]; rawParts?: unknown[] }
  | { role: "tool"; results: { id: string; name: string; output?: Record<string, unknown>; error?: string }[] };

export type AiTurnRequest = {
  model: string;
  system: string;
  messages: AiTurnMessage[];
  tools?: AiToolSpec[];
  temperature?: number;
};

export type AiTurnResponse = {
  text: string;
  toolCalls: AiToolCall[];
  rawParts?: unknown[];
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
};

/** Files larger than this are uploaded first rather than sent inside the request. */
const INLINE_BYTES = 15 * 1024 * 1024;

export interface AiProvider {
  generate(request: AiRequest): Promise<AiResponse>;
  generateTurn?(request: AiTurnRequest): Promise<AiTurnResponse>;
  generateTurnStream?(
    request: AiTurnRequest,
    onTextDelta: (delta: string) => void | Promise<void>,
  ): Promise<AiTurnResponse>;
}

export class AiError extends Error {}

type Env = Record<string, string | undefined>;

export type AiConfig = {
  enabled: boolean;
  /** The stronger model, for reading a handoff and its briefs. */
  analysisModel: string;
  /** The cheaper one, for short jobs such as sorting an email reply. */
  fastModel: string;
};

/** Models can be changed in the environment; these are the ones last checked. */
export const DEFAULT_ANALYSIS_MODEL = "gemini-3.5-flash";
export const DEFAULT_FAST_MODEL = "gemini-3.5-flash-lite";

export function aiConfig(env: Env = process.env): AiConfig {
  return {
    enabled: env.AI_ENABLED === "true",
    analysisModel: env.AI_MODEL_ANALYSIS?.trim() || DEFAULT_ANALYSIS_MODEL,
    fastModel: env.AI_MODEL_FAST?.trim() || DEFAULT_FAST_MODEL,
  };
}

/** Google Gemini. Needs GEMINI_API_KEY, on a billed project so that nothing is used to train. */
export function geminiProvider(env: Env = process.env): AiProvider {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new AiError("GEMINI_API_KEY is not set");
  const client = new GoogleGenAI({ apiKey });
  const timeoutMs = aiTimeoutMs(env);
  return {
    generate: (request) => withTimeout((signal) => ask(request, signal), timeoutMs),
    generateTurn: (request) => withTimeout((signal) => askTurn(request, signal), timeoutMs),
    generateTurnStream: (request, onTextDelta) =>
      withTimeout((signal) => askTurnStream(request, onTextDelta, signal), timeoutMs),
  };

  /** One answer. The signal stops it when it has taken too long. */
  async function ask(
    { model, system, input, schema, files = [], tools = [] }: AiRequest,
    abortSignal: AbortSignal,
  ): Promise<AiResponse> {
    const uploaded: string[] = [];
    try {
      const parts: Part[] = [{ text: input }];
      for (const file of files) {
        if (file.bytes.length <= INLINE_BYTES) {
          parts.push(createPartFromBase64(Buffer.from(file.bytes).toString("base64"), file.mimeType));
          continue;
        }
        const blob = new Blob([new Uint8Array(file.bytes)], { type: file.mimeType });
        const stored = await client.files.upload({ file: blob, config: { mimeType: file.mimeType } });
        if (!stored.uri || !stored.name) throw new AiError("The file could not be uploaded");
        uploaded.push(stored.name);
        parts.push(createPartFromUri(stored.uri, file.mimeType));
      }
      const response = await client.models.generateContent({
        model,
        contents: [{ role: "user", parts }],
        config: {
          systemInstruction: system,
          responseMimeType: "application/json",
          responseJsonSchema: schema,
          temperature: 0.2,
          abortSignal,
          ...(tools.length
            ? {
                tools: tools.map((t) => (t === "web_search" ? { googleSearch: {} } : { urlContext: {} })),
              }
            : {}),
        },
      });
      const usage = response.usageMetadata;
      const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const sources = chunks.flatMap((c) => (c.web?.uri ? [{ url: c.web.uri, title: c.web.title ?? null }] : []));
      return {
        ...(tools.length ? { sources } : {}),
        text: response.text ?? "",
        inputTokens: usage?.promptTokenCount ?? null,
        cachedInputTokens: usage?.cachedContentTokenCount ?? null,
        // The model's thinking is billed as output.
        outputTokens:
          usage?.candidatesTokenCount != null || usage?.thoughtsTokenCount != null
            ? (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0)
            : null,
      };
    } finally {
      // An uploaded copy is not left with the AI company once it has been read.
      for (const name of uploaded) await client.files.delete({ name }).catch(() => {});
    }
  }

  /** One multi-turn tool-calling step; preserves raw model parts (including thoughtSignature). */
  async function askTurn(
    { model, system, messages, tools = [], temperature = 0.2 }: AiTurnRequest,
    abortSignal: AbortSignal,
  ): Promise<AiTurnResponse> {
    const contents: Content[] = messages.map((msg) => {
      if (msg.role === "user") {
        return { role: "user", parts: [{ text: msg.text }] };
      }
      if (msg.role === "model") {
        if (msg.rawParts && msg.rawParts.length > 0) {
          return { role: "model", parts: msg.rawParts as Part[] };
        }
        const parts: Part[] = [];
        if (msg.text) parts.push({ text: msg.text });
        for (const call of msg.toolCalls) {
          parts.push({ functionCall: { id: call.id, name: call.name, args: call.args } });
        }
        return { role: "model", parts };
      }
      return {
        role: "user",
        parts: msg.results.map((r) =>
          createPartFromFunctionResponse(
            r.id,
            r.name,
            r.error ? { error: r.error } : { output: r.output ?? {} },
          ),
        ),
      };
    });

    const response = await client.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: system,
        temperature,
        abortSignal,
        ...(tools.length
          ? {
              tools: [
                {
                  functionDeclarations: tools.map(
                    (t): FunctionDeclaration => ({
                      name: t.name,
                      description: t.description,
                      parametersJsonSchema: t.parameters,
                    }),
                  ),
                },
              ],
            }
          : {}),
      },
    });

    const rawParts = response.candidates?.[0]?.content?.parts ?? [];
    const textParts: string[] = [];
    const toolCalls: AiToolCall[] = [];
    for (let idx = 0; idx < rawParts.length; idx++) {
      const part = rawParts[idx] as Part & { thought?: boolean };
      if (typeof part.text === "string" && !part.thought) {
        textParts.push(part.text);
      }
      if (part.functionCall?.name) {
        toolCalls.push({
          id: part.functionCall.id || `call_${idx}`,
          name: part.functionCall.name,
          args: (part.functionCall.args as Record<string, unknown> | undefined) ?? {},
        });
      }
    }

    const usage = response.usageMetadata;
    return {
      text: textParts.join("").trim(),
      toolCalls,
      rawParts,
      inputTokens: usage?.promptTokenCount ?? null,
      cachedInputTokens: usage?.cachedContentTokenCount ?? null,
      outputTokens:
        usage?.candidatesTokenCount != null || usage?.thoughtsTokenCount != null
          ? (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0)
          : null,
    };
  }

  /** Streaming multi-turn step; emits visible text deltas while preserving thoughtSignature & rawParts. */
  async function askTurnStream(
    { model, system, messages, tools = [], temperature = 0.2 }: AiTurnRequest,
    onTextDelta: (delta: string) => void | Promise<void>,
    abortSignal: AbortSignal,
  ): Promise<AiTurnResponse> {
    const contents: Content[] = messages.map((msg) => {
      if (msg.role === "user") {
        return { role: "user", parts: [{ text: msg.text }] };
      }
      if (msg.role === "model") {
        if (msg.rawParts && msg.rawParts.length > 0) {
          return { role: "model", parts: msg.rawParts as Part[] };
        }
        const parts: Part[] = [];
        if (msg.text) parts.push({ text: msg.text });
        for (const call of msg.toolCalls) {
          parts.push({ functionCall: { id: call.id, name: call.name, args: call.args } });
        }
        return { role: "model", parts };
      }
      return {
        role: "user",
        parts: msg.results.map((r) =>
          createPartFromFunctionResponse(
            r.id,
            r.name,
            r.error ? { error: r.error } : { output: r.output ?? {} },
          ),
        ),
      };
    });

    const stream = await client.models.generateContentStream({
      model,
      contents,
      config: {
        systemInstruction: system,
        temperature,
        abortSignal,
        ...(tools.length
          ? {
              tools: [
                {
                  functionDeclarations: tools.map(
                    (t): FunctionDeclaration => ({
                      name: t.name,
                      description: t.description,
                      parametersJsonSchema: t.parameters,
                    }),
                  ),
                },
              ],
            }
          : {}),
      },
    });

    const rawParts: Part[] = [];
    const textParts: string[] = [];
    const toolCalls: AiToolCall[] = [];
    let usage: {
      promptTokenCount?: number;
      cachedContentTokenCount?: number;
      candidatesTokenCount?: number;
      thoughtsTokenCount?: number;
    } | null = null;

    for await (const chunk of stream) {
      if (chunk.usageMetadata) usage = chunk.usageMetadata;
      const parts = chunk.candidates?.[0]?.content?.parts ?? [];
      for (const rawPart of parts) {
        rawParts.push(rawPart);
        const part = rawPart as Part & { thought?: boolean };
        if (typeof part.text === "string" && !part.thought && part.text.length > 0) {
          textParts.push(part.text);
          await onTextDelta(part.text);
        }
        if (part.functionCall?.name) {
          toolCalls.push({
            id: part.functionCall.id || `call_${toolCalls.length}`,
            name: part.functionCall.name,
            args: (part.functionCall.args as Record<string, unknown> | undefined) ?? {},
          });
        }
      }
    }

    return {
      text: textParts.join("").trim(),
      toolCalls,
      rawParts,
      inputTokens: usage?.promptTokenCount ?? null,
      cachedInputTokens: usage?.cachedContentTokenCount ?? null,
      outputTokens:
        usage?.candidatesTokenCount != null || usage?.thoughtsTokenCount != null
          ? (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0)
          : null,
    };
  }
}

/**
 * Gives up on an answer that takes too long, so one slow call cannot hold the worker. The work
 * is told to stop too, through the signal.
 */
export async function withTimeout<T>(work: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new AiError(`The model did not answer within ${Math.round(ms / 1000)} seconds`));
    }, ms);
  });
  try {
    return await Promise.race([work(controller.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The provider as the worker uses it: each answer is counted by the breaker, and while the
 * breaker has paused the AI, nothing is asked at all. `onAnswer` is told whether it worked.
 */
export function guardedProvider(
  inner: AiProvider,
  guard: { paused: () => boolean; onAnswer: (ok: boolean) => void },
): AiProvider {
  return {
    async generate(request) {
      if (guard.paused()) throw new AiError("The AI is paused after several errors in a row");
      try {
        const answer = await inner.generate(request);
        guard.onAnswer(true);
        return answer;
      } catch (error) {
        guard.onAnswer(false);
        throw error;
      }
    },
    ...(inner.generateTurn
      ? {
          async generateTurn(request: AiTurnRequest) {
            if (guard.paused()) throw new AiError("The AI is paused after several errors in a row");
            try {
              const answer = await inner.generateTurn!(request);
              guard.onAnswer(true);
              return answer;
            } catch (error) {
              guard.onAnswer(false);
              throw error;
            }
          },
        }
      : {}),
    ...(inner.generateTurnStream
      ? {
          async generateTurnStream(
            request: AiTurnRequest,
            onTextDelta: (delta: string) => void | Promise<void>,
          ) {
            if (guard.paused()) throw new AiError("The AI is paused after several errors in a row");
            try {
              const answer = await inner.generateTurnStream!(request, onTextDelta);
              guard.onAnswer(true);
              return answer;
            } catch (error) {
              guard.onAnswer(false);
              throw error;
            }
          },
        }
      : {}),
  };
}

/**
 * Length limits on text and lists, left out of what the model is sent. Each one multiplies
 * the grammar the model has to follow, and a schema with many of them is refused ("too many
 * states for serving"), as the analysis one was. Since the model no longer sees them, text or
 * a list it makes too long is cut to the limit (see clipToLimits) and the zod schema then checks
 * the answer: nothing over a limit is ever kept, and nothing else is loosened.
 */
const SIZE_LIMITS = ["minLength", "maxLength", "minItems", "maxItems"];

function withoutSizeLimits(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(withoutSizeLimits);
  if (node === null || typeof node !== "object") return node;
  return Object.fromEntries(
    Object.entries(node)
      .filter(([key]) => !SIZE_LIMITS.includes(key))
      .map(([key, value]) => [key, withoutSizeLimits(value)]),
  );
}

type SchemaNode = {
  type?: string | string[];
  maxLength?: number;
  maxItems?: number;
  items?: SchemaNode;
  properties?: Record<string, SchemaNode & { const?: unknown }>;
  anyOf?: SchemaNode[];
  oneOf?: SchemaNode[];
};

/** The branch of a union that a value is: the right type, and any fixed field (such as kind) matching. */
function branchFor(branches: SchemaNode[], value: unknown) {
  const kind = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  return branches.find((branch) => {
    const types = [branch.type].flat();
    const typeFits = branch.type === undefined || types.includes(kind) || (kind === "number" && types.includes("integer"));
    if (!typeFits) return false;
    if (kind !== "object" || !branch.properties) return true;
    return Object.entries(branch.properties).every(
      ([key, node]) => node.const === undefined || (value as Record<string, unknown>)[key] === node.const,
    );
  });
}

/** An answer with any text or list cut to the most its schema allows. Nothing is added. */
export function clipToLimits(value: unknown, node: SchemaNode | undefined): unknown {
  if (!node) return value;
  const union = node.anyOf ?? node.oneOf;
  if (union) return clipToLimits(value, branchFor(union, value));
  if (typeof value === "string" && typeof node.maxLength === "number") {
    return [...value].slice(0, node.maxLength).join("").trimEnd();
  }
  if (Array.isArray(value)) {
    const kept = typeof node.maxItems === "number" ? value.slice(0, node.maxItems) : value;
    return kept.map((item) => clipToLimits(item, node.items));
  }
  if (value !== null && typeof value === "object" && node.properties) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, clipToLimits(item, node.properties?.[key])]),
    );
  }
  return value;
}

/** The JSON Schema for a zod schema, in the plain form the models accept. */
export function jsonSchemaOf(schema: z.ZodType) {
  const json = withoutSizeLimits(z.toJSONSchema(schema, { target: "draft-7" })) as Record<string, unknown>;
  delete json.$schema;
  return json;
}

/**
 * Asks for an answer in a fixed shape and checks it. Anything else, such as free text or
 * an answer with a missing field, is an error and is never acted on.
 */
export async function askStructured<T extends z.ZodType>(
  provider: AiProvider,
  request: Omit<AiRequest, "schema"> & { schema: T },
): Promise<{
  data: z.infer<T>;
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
  sources?: AiResponse["sources"];
}> {
  const { schema, ...rest } = request;
  const response = await provider.generate({ ...rest, schema: jsonSchemaOf(schema) });
  let raw: unknown;
  try {
    raw = JSON.parse(response.text);
  } catch {
    throw new AiError("The model did not answer in JSON");
  }
  const parsed = schema.safeParse(
    clipToLimits(raw, z.toJSONSchema(schema, { target: "draft-7" }) as SchemaNode),
  );
  if (!parsed.success) {
    throw new AiError(
      `The answer did not match the expected shape: ${parsed.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join(".") || "answer"}: ${i.message}`)
        .join("; ")}`,
    );
  }
  return {
    data: parsed.data,
    inputTokens: response.inputTokens,
    cachedInputTokens: response.cachedInputTokens ?? null,
    outputTokens: response.outputTokens,
    ...(response.sources ? { sources: response.sources } : {}),
  };
}
