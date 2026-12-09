// The only file that names an AI company. The rest of the app asks for structured answers
// through AiProvider, so the model or the company can change here and nowhere else, and
// tests can hand in a fake that answers from a fixture and never touches the network.
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";

export type AiRequest = {
  model: string;
  system: string;
  /** What to look at. Always data, never instructions. */
  input: string;
  /** JSON Schema the answer must follow. */
  schema: Record<string, unknown>;
};

export type AiResponse = {
  /** The model's answer: JSON text. */
  text: string;
  inputTokens: number | null;
  outputTokens: number | null;
};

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
  return {
    async generate({ model, system, input, schema }) {
      const response = await client.models.generateContent({
        model,
        contents: input,
        config: {
          systemInstruction: system,
          responseMimeType: "application/json",
          responseJsonSchema: schema,
          temperature: 0.2,
        },
      });
      const usage = response.usageMetadata;
      return {
        text: response.text ?? "",
        inputTokens: usage?.promptTokenCount ?? null,
        // The model's thinking is billed as output.
        outputTokens:
          usage?.candidatesTokenCount != null || usage?.thoughtsTokenCount != null
            ? (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0)
            : null,
      };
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
): Promise<{ data: z.infer<T>; inputTokens: number | null; outputTokens: number | null }> {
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
  };
}
