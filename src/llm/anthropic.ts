import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { Llm, Model } from "./llm.ts";

/** Room for adaptive thinking plus a grade of a dozen criteria. */
const MAX_TOKENS = 8000;

/** A student is waiting in Telegram: fail fast and let the caller retry or escalate. */
const TIMEOUT_MS = 60_000;

export const EFFORT = "medium";

/**
 * Claude with structured output. Uses `messages.create` and parses the text itself instead of `messages.parse`,
 * which throws on a reply that does not fit and loses the call's usage; here such a call is still counted.
 */
export function createAnthropicLlm(options: { model: Model; client?: Anthropic }): Llm {
  const { model, client = new Anthropic({ timeout: TIMEOUT_MS }) } = options;
  return {
    async structured({ purpose, system, prompt, schema }) {
      const started = performance.now();
      const message = await client.messages.create({
        model,
        max_tokens: MAX_TOKENS,
        system,
        messages: [{ role: "user", content: prompt }],
        output_config: { effort: EFFORT, format: zodOutputFormat(schema) },
      });
      const call = {
        purpose,
        model,
        inputTokens: message.usage.input_tokens,
        outputTokens: message.usage.output_tokens,
        latencyMs: Math.round(performance.now() - started),
      };

      const text = message.content.find((block) => block.type === "text")?.text;
      if (text === undefined) return { output: null, call };
      try {
        const parsed = schema.safeParse(JSON.parse(text));
        return { output: parsed.success ? parsed.data : null, call };
      } catch {
        return { output: null, call }; // not JSON
      }
    },
  };
}
