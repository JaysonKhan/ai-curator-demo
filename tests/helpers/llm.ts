import type { Llm, StructuredRequest } from "../../src/llm/llm.ts";

/**
 * A model that answers with `replies` in order: an Error is thrown, anything else goes through the request's schema,
 * as the real client does (a reply that does not fit comes back as null output).
 */
export function fakeLlm(replies: unknown[]) {
  const requests: StructuredRequest<never>[] = [];
  const llm: Llm = {
    async structured(request) {
      requests.push(request as StructuredRequest<never>);
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      const parsed = request.schema.safeParse(reply);
      const call = {
        purpose: request.purpose,
        model: "claude-haiku-5-5" as const,
        inputTokens: 1000,
        outputTokens: 500,
        latencyMs: 1,
      };
      return { output: parsed.success ? parsed.data : null, call };
    },
  };
  return { llm, requests };
}
