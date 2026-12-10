import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { Llm, LlmCall } from "../../src/llm/llm.ts";
import { recordLlmCall, spentTodayUsd, withRecording } from "../../src/llm/record.ts";
import { freshSchema, testDb, truncateAll } from "../helpers/db.ts";

const sql = testDb();

beforeAll(() => freshSchema(sql));
beforeEach(() => truncateAll(sql));
afterAll(() => sql.end());

const call: LlmCall = {
  purpose: "grade",
  model: "claude-haiku-5-5",
  inputTokens: 2000,
  outputTokens: 800,
  latencyMs: 1234,
};

function storedCalls() {
  return sql`
    select purpose, model, input_tokens, output_tokens, latency_ms, cost_usd::float8 as cost
    from llm_calls order by id
  `;
}

describe("recordLlmCall", () => {
  it("stores the call with its cost in dollars", async () => {
    await recordLlmCall(sql, call);
    expect(await storedCalls()).toEqual([
      {
        purpose: "grade",
        model: "claude-haiku-5-5",
        input_tokens: 2000,
        output_tokens: 800,
        latency_ms: 1234,
        cost: 0.0006,
      },
    ]);
  });
});

describe("withRecording", () => {
  it("stores every call the wrapped model makes, including one whose output did not fit", async () => {
    const outputs = [null, { answer: "да" }];
    const inner: Llm = {
      structured: async ({ schema }) => {
        const next = outputs.shift();
        return { output: next ? schema.parse(next) : null, call };
      },
    };
    const llm = withRecording(inner, sql);
    const request = { purpose: "grade", system: "", prompt: "", schema: z.object({ answer: z.string() }) };

    expect((await llm.structured(request)).output).toBeNull();
    expect((await llm.structured(request)).output).toEqual({ answer: "да" });
    expect(await storedCalls()).toHaveLength(2);
  });
});

describe("spentTodayUsd", () => {
  it("sums today's spend, leaving out earlier days", async () => {
    expect(await spentTodayUsd(sql)).toBe(0);
    await recordLlmCall(sql, call);
    await recordLlmCall(sql, call);
    await recordLlmCall(sql, call);
    await sql`update llm_calls set created_at = now() - interval '2 days' where id = (select min(id) from llm_calls)`;
    expect(await spentTodayUsd(sql)).toBeCloseTo(0.0012, 10);
  });
});
