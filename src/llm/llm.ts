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

/** A tool the assistant may call. `inputSchema` is JSON Schema with every property required and no others allowed. */
export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}

export interface ToolResult {
  id: string;
  content: string;
  isError?: boolean;
}

/**
 * One turn of the assistant's conversation. A model reply is kept as the provider returned it (`raw`) and sent back
 * unchanged: it may hold thinking blocks the provider wants to see again.
 */
export type AgentMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; raw: unknown }
  | { role: "tool_results"; results: ToolResult[] };

export interface AgentStepRequest {
  purpose: string;
  system: string;
  tools: ToolSpec[];
  messages: AgentMessage[];
}

export interface AgentStep {
  /** The reply's text; empty when it only calls tools. */
  text: string;
  /** Empty when the reply is final. A reply cut off by the token limit or refused calls nothing. */
  toolCalls: ToolCall[];
  raw: unknown;
  call: LlmCall;
}

/** One model reply with tools, for the assistant's loop (src/assistant). Tests use a fake. */
export interface AgentLlm {
  step(request: AgentStepRequest): Promise<AgentStep>;
}

export function costUsd(call: Pick<LlmCall, "model" | "inputTokens" | "outputTokens">): number {
  const price = PRICES_PER_MTOK[call.model];
  return (call.inputTokens * price.input + call.outputTokens * price.output) / 1_000_000;
}
