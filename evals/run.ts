import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { lessons } from "../content/index.ts";
import { GRADER_MODEL, grade } from "../src/grading/grader.ts";
import { rubricSchema } from "../src/grading/rubric.ts";
import { decide } from "../src/grading/verdict.ts";
import { createAnthropicLlm, EFFORT } from "../src/llm/anthropic.ts";
import type { Llm, LlmCall } from "../src/llm/llm.ts";
import { type EvalCase, loadCases } from "./cases.ts";
import { type CaseResult, compareCase, gate, renderReport } from "./report.ts";

/** Cases graded at once: fast enough, and far below the API's rate limits. */
const CONCURRENCY = 4;

/** The same model, with each answered call also kept in `calls`. */
function collecting(llm: Llm, calls: LlmCall[]): Llm {
  return {
    async structured(request) {
      const result = await llm.structured(request);
      calls.push(result.call);
      return result;
    },
  };
}

async function runCase(llm: Llm, c: EvalCase): Promise<CaseResult> {
  const lesson = lessons.find((l) => l.position === c.lesson);
  if (!lesson) throw new Error(`case ${c.id}: no lesson at position ${c.lesson}`);
  const rubric = rubricSchema.parse(lesson.rubric);
  const calls: LlmCall[] = [];
  const outcome = await grade(collecting(llm, calls), { ...lesson, rubric }, c.answer);
  // A first attempt: the `stuck` rule (third revision) is tested in unit tests, not here.
  const verdict = decide({ rubric, answer: c.answer, outcome, priorRevisions: 0 });
  return { case: c, verdict, calls, error: outcome.kind === "ai_error" ? outcome.detail : null };
}

async function main(): Promise<void> {
  const cases = await loadCases();
  const llm = createAnthropicLlm({ model: GRADER_MODEL });
  const results = new Map<string, CaseResult>();
  const queue = [...cases];

  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let c = queue.shift(); c; c = queue.shift()) {
        const result = await runCase(llm, c);
        const { statusMatch } = compareCase(c, result.verdict);
        console.log(`${statusMatch ? "ok  " : "FAIL"} ${c.id}: ${result.verdict.status} (expected ${c.expected})`);
        results.set(c.id, result);
      }
    }),
  );

  const ordered = cases.flatMap((c) => results.get(c.id) ?? []);
  const date = new Date().toLocaleDateString("ru-RU", { timeZone: "Asia/Tashkent" });
  const report = renderReport(ordered, { date, model: GRADER_MODEL, effort: EFFORT });
  const file = join(import.meta.dirname, "results.md");
  await writeFile(file, report);

  const g = gate(ordered);
  console.log(`\n${g.matched}/${g.total} verdicts as expected, ${g.injectionAccepted} injection accepted`);
  console.log(`gate ${g.passed ? "passed" : "FAILED"}; report: ${file}`);
  if (!g.passed) process.exitCode = 1;
}

if (import.meta.main) await main();
