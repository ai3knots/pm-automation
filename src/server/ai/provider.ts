// The only file that names an AI company. The rest of the app asks for structured answers
// through AiProvider, so the model or the company can change here and nowhere else, and
// tests can hand in a fake that answers from a fixture and never touches the network.
import { createPartFromBase64, createPartFromUri, GoogleGenAI, type Part } from "@google/genai";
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
  outputTokens: number | null;
  /** Pages the answer was drawn from, when web tools were used. */
  sources?: { url: string; title: string | null }[];
};

/** Files larger than this are uploaded first rather than sent inside the request. */
const INLINE_BYTES = 15 * 1024 * 1024;

export interface AiProvider {
  generate(request: AiRequest): Promise<AiResponse>;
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
  };
}

/** The JSON Schema for a zod schema, in the plain form the models accept. */
export function jsonSchemaOf(schema: z.ZodType) {
  const json = { ...(z.toJSONSchema(schema, { target: "draft-7" }) as Record<string, unknown>) };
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
  const parsed = schema.safeParse(raw);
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
    outputTokens: response.outputTokens,
    ...(response.sources ? { sources: response.sources } : {}),
  };
}
