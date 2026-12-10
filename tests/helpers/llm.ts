import type { AgentLlm, AgentStepRequest, Llm, StructuredRequest } from "../../src/llm/llm.ts";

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

export interface ScriptedStep {
  text?: string;
  tools?: { name: string; input: unknown }[];
}

/**
 * An assistant model that plays `steps` in order: each is the text and tool calls of one reply, an Error is thrown.
 * Requests are kept as they were at the time of the call (the loop keeps adding to its message list).
 */
export function fakeAgent(steps: (ScriptedStep | Error)[]) {
  const requests: AgentStepRequest[] = [];
  let ids = 0;
  const agent: AgentLlm = {
    async step(request) {
      requests.push({ ...request, messages: [...request.messages] });
      const next = steps.shift();
      if (next instanceof Error) throw next;
      if (!next) throw new Error("fake agent: no step scripted");
      const toolCalls = (next.tools ?? []).map((t) => ({ id: `call_${++ids}`, ...t }));
      const call = {
        purpose: request.purpose,
        model: "claude-haiku-5-5" as const,
        inputTokens: 1500,
        outputTokens: 300,
        latencyMs: 1,
      };
      return { text: next.text ?? "", toolCalls, raw: [{ scripted: next }], call };
    },
  };
  return { agent, requests };
}
