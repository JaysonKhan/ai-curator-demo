import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { GRADE_ATTEMPTS } from "../../src/grading/grader.ts";
import { createAnthropicLlm, defaultClient } from "../../src/llm/anthropic.ts";
import { costUsd } from "../../src/llm/llm.ts";

const schema = z.object({ answer: z.string() });
const request = { purpose: "grade", system: "Системный промпт", prompt: "Вопрос", schema };

function message(content: object[], stopReason = "end_turn") {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    content,
    stop_reason: stopReason,
    stop_sequence: null,
    usage: { input_tokens: 1200, output_tokens: 300 },
  };
}

/** A real SDK client whose HTTP layer returns a canned Messages API reply and keeps the request bodies. */
function fakeClient(reply: object, bodies: unknown[] = []): Anthropic {
  const fetch = async (_url: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify(reply), { status: 200, headers: { "content-type": "application/json" } });
  };
  return new Anthropic({ apiKey: "test-key", fetch, maxRetries: 0 });
}

function llmReplying(content: object[], stopReason?: string) {
  return createAnthropicLlm({ model: "claude-haiku-5-5", client: fakeClient(message(content, stopReason)) });
}

describe("createAnthropicLlm", () => {
  it("sends the system prompt, the prompt as a user turn, the schema as structured output and the effort", async () => {
    const bodies: unknown[] = [];
    const client = fakeClient(message([{ type: "text", text: '{"answer":"да"}' }]), bodies);
    await createAnthropicLlm({ model: "claude-haiku-5-5", client }).structured(request);

    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({
      model: "claude-haiku-5-5",
      system: "Системный промпт",
      messages: [{ role: "user", content: "Вопрос" }],
      output_config: { effort: "medium", format: { type: "json_schema" } },
    });
  });

  it("returns the parsed output and the call's usage", async () => {
    const result = await llmReplying([{ type: "text", text: '{"answer":"да"}' }]).structured(request);

    expect(result.output).toEqual({ answer: "да" });
    expect(result.call).toMatchObject({
      purpose: "grade",
      model: "claude-haiku-5-5",
      inputTokens: 1200,
      outputTokens: 300,
    });
    expect(result.call.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("reads the text block that follows a thinking block", async () => {
    const content = [
      { type: "thinking", thinking: "", signature: "sig" },
      { type: "text", text: '{"answer":"после размышления"}' },
    ];
    const result = await llmReplying(content).structured(request);
    expect(result.output).toEqual({ answer: "после размышления" });
  });

  it("returns null output but keeps the usage when the reply does not fit the schema", async () => {
    const result = await llmReplying([{ type: "text", text: '{"answer":5}' }]).structured(request);
    expect(result.output).toBeNull();
    expect(result.call.outputTokens).toBe(300);
  });

  it("returns null output when the reply is not JSON", async () => {
    const result = await llmReplying([{ type: "text", text: "Не могу ответить" }]).structured(request);
    expect(result.output).toBeNull();
  });

  it("returns null output when the model refused and sent no text", async () => {
    const result = await llmReplying([], "refusal").structured(request);
    expect(result.output).toBeNull();
    expect(result.call.inputTokens).toBe(1200);
  });
});

describe("costUsd", () => {
  it("prices input and output tokens per million at the model's rate", () => {
    expect(costUsd({ model: "claude-haiku-5-5", inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(0.6);
    expect(costUsd({ model: "claude-haiku-5-5", inputTokens: 2_000, outputTokens: 800 })).toBeCloseTo(0.0006, 10);
  });
});

describe("defaultClient", () => {
  it("gives a waiting student a verdict or a hand-over to a curator within about 80 seconds", () => {
    const client = defaultClient();
    expect(client.timeout).toBe(20_000);
    expect(client.maxRetries).toBe(1);
    // Worst case: every request times out, the SDK retries once and the grader makes its second attempt.
    expect(client.timeout * (client.maxRetries + 1) * GRADE_ATTEMPTS).toBeLessThanOrEqual(80_000);
  });
});

describe("createAnthropicLlm().step", () => {
  const tool = {
    name: "search_lessons",
    description: "Поиск",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  };
  const toolUse = { type: "tool_use", id: "toolu_1", name: "search_lessons", input: { query: "отчёт" } };

  it("sends the tools as strict and returns the calls with the reply to echo back", async () => {
    const bodies: unknown[] = [];
    const content = [{ type: "thinking", thinking: "", signature: "sig" }, { type: "text", text: "Ищу." }, toolUse];
    const client = fakeClient(message(content, "tool_use"), bodies);
    const step = await createAnthropicLlm({ model: "claude-haiku-5-5", client }).step({
      purpose: "assistant",
      system: "Система",
      tools: [tool],
      messages: [{ role: "user", content: "Вопрос" }],
    });

    expect(bodies[0]).toMatchObject({
      system: "Система",
      tools: [{ name: "search_lessons", description: "Поиск", input_schema: tool.inputSchema, strict: true }],
      messages: [{ role: "user", content: "Вопрос" }],
      output_config: { effort: "medium" },
    });
    expect(step.text).toBe("Ищу.");
    expect(step.toolCalls).toEqual([{ id: "toolu_1", name: "search_lessons", input: { query: "отчёт" } }]);
    expect(step.raw).toEqual(content);
    expect(step.call).toMatchObject({ purpose: "assistant", inputTokens: 1200, outputTokens: 300 });
  });

  it("sends the model's earlier reply back unchanged, then the tool results as a user turn", async () => {
    const bodies: unknown[] = [];
    const client = fakeClient(message([{ type: "text", text: "Готово." }]), bodies);
    await createAnthropicLlm({ model: "claude-haiku-5-5", client }).step({
      purpose: "assistant",
      system: "Система",
      tools: [tool],
      messages: [
        { role: "user", content: "Вопрос" },
        { role: "assistant", raw: [toolUse] },
        { role: "tool_results", results: [{ id: "toolu_1", content: "Нет такого", isError: true }] },
      ],
    });
    expect((bodies[0] as { messages: unknown[] }).messages).toEqual([
      { role: "user", content: "Вопрос" },
      { role: "assistant", content: [toolUse] },
      {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "Нет такого", is_error: true }],
      },
    ]);
  });

  it("calls no tool from a reply cut off by the token limit", async () => {
    const step = await llmReplying([toolUse], "max_tokens").step({
      purpose: "assistant",
      system: "",
      tools: [tool],
      messages: [{ role: "user", content: "Вопрос" }],
    });
    expect(step.toolCalls).toEqual([]);
  });
});
