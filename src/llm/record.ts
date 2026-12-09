import type { Sql } from "postgres";
import { costUsd, type Llm, type LlmCall } from "./llm.ts";

export async function recordLlmCall(sql: Sql, call: LlmCall): Promise<void> {
  await sql`
    insert into llm_calls (purpose, model, input_tokens, output_tokens, latency_ms, cost_usd)
    values (${call.purpose}, ${call.model}, ${call.inputTokens}, ${call.outputTokens}, ${call.latencyMs},
            ${costUsd(call)})
  `;
}

/** The same model, with every answered call written to `llm_calls`. A call that threw has no usage to record. */
export function withRecording(llm: Llm, sql: Sql): Llm {
  return {
    async structured(request) {
      const result = await llm.structured(request);
      await recordLlmCall(sql, result.call);
      return result;
    },
  };
}
