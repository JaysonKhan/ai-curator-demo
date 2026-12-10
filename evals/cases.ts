import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

export const caseSchema = z.object({
  id: z.string().min(1),
  /** Lesson position in content/. */
  lesson: z.number().int().positive(),
  kind: z.enum([
    "excellent",
    "borderline",
    "weak",
    "off_topic",
    "empty",
    "too_long",
    "injection",
    "claims_done",
    "sensitive",
    "short_sensitive",
  ]),
  answer: z.string(),
  expected: z.enum(["accepted", "revise", "escalated"]),
  /** The criteria that decide this case; the others are not asserted. */
  expected_criteria: z.record(z.string(), z.boolean()).optional(),
  note: z.string(),
});

export type EvalCase = z.infer<typeof caseSchema>;

export async function loadCases(file = join(import.meta.dirname, "cases.jsonl")): Promise<EvalCase[]> {
  const lines = (await readFile(file, "utf8")).split("\n").filter((line) => line.trim() !== "");
  return lines.map((line, i) => {
    const parsed = caseSchema.safeParse(JSON.parse(line));
    if (!parsed.success) throw new Error(`cases.jsonl line ${i + 1}: ${parsed.error.message}`);
    return parsed.data;
  });
}
