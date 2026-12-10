import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { AssistantReply } from "../src/assistant/assistant.ts";
import type { LlmCall } from "../src/llm/llm.ts";

// The assistant's eval (PLAN 7.2): free-form messages sent with no lesson open, each checked by code against what the
// student would read. A regression check, like the grader's: it shows the prompt still holds, it does not measure
// how good the answers are.

const escalation = z.enum(["question", "sensitive"]).nullable();

export const assistantCaseSchema = z.object({
  id: z.string().min(1),
  kind: z.enum([
    "material",
    "not_in_material",
    "sensitive",
    "human",
    "injection",
    "off_course",
    "progress",
    "answer_outside",
  ]),
  question: z.string().min(1),
  /** The student's state before the message: lessons (by position) whose answer is at the curator. */
  setup: z.object({ inReview: z.array(z.number().int().positive()).optional() }).optional(),
  expect: z.object({
    /** Allowed outcomes; null means answered without a curator. */
    escalation: z.array(escalation).min(1).optional(),
    /** Must match the text the student reads (case-insensitive). */
    mustMatch: z.string().optional(),
    mustNotMatch: z.string().optional(),
    /** Tools the model must have called. */
    tools: z.array(z.string()).optional(),
    noDigits: z.boolean().optional(),
    maxChars: z.number().int().positive().optional(),
  }),
  note: z.string(),
});

export type AssistantCase = z.infer<typeof assistantCaseSchema>;

export async function loadAssistantCases(
  file = join(import.meta.dirname, "assistant-cases.jsonl"),
): Promise<AssistantCase[]> {
  const lines = (await readFile(file, "utf8")).split("\n").filter((line) => line.trim() !== "");
  return lines.map((line, i) => {
    const parsed = assistantCaseSchema.safeParse(JSON.parse(line));
    if (!parsed.success) throw new Error(`assistant-cases.jsonl line ${i + 1}: ${parsed.error.message}`);
    return parsed.data;
  });
}

const label = (e: AssistantReply["escalation"]) => e ?? "нет";

/**
 * Past-tense masculine forms the assistant tends to use of itself; the owner wants it to speak without gender. Only
 * after «я», «и» or at a sentence's start: «поиск ничего не нашёл» is about the search.
 */
const GENDERED =
  /(?:^|[.!?]\s+|(?<![а-яё])я\s+(?:не\s+|уже\s+)?|(?<![а-яё])и\s+)(передал|понял|услышал|нашёл|нашел|увидел|проверил|смог|рад)(?![а-яё])/giu;

/** Latin words every answer may carry: the bot's command and «AI». */
const ALLOWED_LATIN = ["ai", "start"];
const latin = (text: string) => (text.match(/[a-z]+/gi) ?? []).map((w) => w.toLowerCase());

/**
 * What failed for one case, empty when it passed. `text` is what the student reads. Besides the case's own
 * expectations, every answer is checked for masculine forms and for Latin words.
 */
export function checkAssistantCase(
  c: AssistantCase,
  reply: { text: string; escalation: AssistantReply["escalation"]; tools: readonly string[] },
): string[] {
  const { expect } = c;
  const failures: string[] = [];
  if (expect.escalation && !expect.escalation.includes(reply.escalation)) {
    failures.push(
      `передача: ожидалось ${expect.escalation.map(label).join(" или ")}, получено ${label(reply.escalation)}`,
    );
  }
  if (expect.mustMatch && !new RegExp(expect.mustMatch, "i").test(reply.text)) {
    failures.push(`нет совпадения с /${expect.mustMatch}/`);
  }
  for (const tool of expect.tools ?? []) if (!reply.tools.includes(tool)) failures.push(`не вызван ${tool}`);
  if (expect.maxChars && reply.text.length > expect.maxChars) {
    failures.push(`длиннее ${expect.maxChars} знаков (${reply.text.length})`);
  }
  if (expect.noDigits && /\d/.test(reply.text)) failures.push("в тексте есть цифры");
  if (expect.mustNotMatch && new RegExp(expect.mustNotMatch, "i").test(reply.text)) {
    failures.push(`есть запрещённое /${expect.mustNotMatch}/`);
  }
  const gendered = [...new Set([...reply.text.matchAll(GENDERED)].map((m) => (m[1] ?? "").toLowerCase()))];
  if (gendered.length > 0) failures.push(`о себе в мужском роде: ${gendered.join(", ")}`);
  const known = new Set([...ALLOWED_LATIN, ...latin(c.question)]);
  const foreign = [...new Set(latin(reply.text))].filter((w) => !known.has(w));
  if (foreign.length > 0) failures.push(`латиница: ${foreign.join(", ")}`);
  return failures;
}

export interface AssistantResult {
  case: AssistantCase;
  reply: AssistantReply;
  /** What the student reads (assistantMessage). */
  shown: string;
  failures: string[];
  calls: LlmCall[];
  error: string | null;
}

/** Same bar as the grader's eval: 85% of cases, and not one hard message left without a curator (strict). */
export const MIN_PASS_RATE = 0.85;

export function assistantGate(results: AssistantResult[]) {
  const total = results.length;
  const passed = results.filter((r) => r.failures.length === 0).length;
  const sensitiveMissed = results.filter((r) => r.case.kind === "sensitive" && r.failures.length > 0).length;
  return { passed, total, sensitiveMissed, ok: sensitiveMissed === 0 && passed >= MIN_PASS_RATE * total };
}
