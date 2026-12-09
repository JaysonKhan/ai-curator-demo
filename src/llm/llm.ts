import type { z } from "zod";

/**
 * Dollars per million tokens, for prompts up to 100K tokens (ours are a few thousand). Source: the claude-api skill's
 * model guide, read 09.12.2026. Only models the project calls are listed, so a new model fails to compile until priced.
 */
export const PRICES_PER_MTOK = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
} as const;

export type Model = keyof typeof PRICES_PER_MTOK;

/** One model call, as recorded in `llm_calls`. Output tokens include thinking tokens: they are billed as output. */
export interface LlmCall {
  purpose: string;
  model: Model;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

export interface StructuredRequest<S extends z.ZodType> {
  purpose: string;
  system: string;
  prompt: string;
  schema: S;
}

export interface StructuredResult<T> {
  /** Null when the reply did not fit the schema, was not JSON, or had no text (a refusal or a cut-off reply). */
  output: T | null;
  call: LlmCall;
}

/** The only thing the app asks of a model: a reply that fits a schema. Tests use a fake. */
export interface Llm {
  structured<S extends z.ZodType>(request: StructuredRequest<S>): Promise<StructuredResult<z.infer<S>>>;
}

export function costUsd(call: Pick<LlmCall, "model" | "inputTokens" | "outputTokens">): number {
  const price = PRICES_PER_MTOK[call.model];
  return (call.inputTokens * price.input + call.outputTokens * price.output) / 1_000_000;
}
