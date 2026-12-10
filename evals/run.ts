import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { lessons } from "../content/index.ts";
import { GRADER_MODEL, grade } from "../src/grading/grader.ts";
import { rubricSchema } from "../src/grading/rubric.ts";
import { decide } from "../src/grading/verdict.ts";
import { createAnthropicLlm, EFFORT } from "../src/llm/anthropic.ts";
import type { Llm, LlmCall } from "../src/llm/llm.ts";
import { type EvalCase, loadCases } from "./cases.ts";
import { allPassed, type CaseResult, compareCase, foreignWords, gate, renderReport } from "./report.ts";

/** Cases graded at once: fast enough, and far below the API's rate limits. */
const CONCURRENCY = 4;

/** The model answers differently each time: several runs show how stable the verdicts are (owner, 10.12). */
const RUNS = 3;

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
  // What the student would read, against what they saw in the lesson card and wrote themselves.
  const texts = [verdict.feedback ?? "", ...verdict.criteria.map((r) => r.note)];
  const seen = [lesson.title, lesson.content_md, lesson.assignment, ...rubric.map((r) => r.title), c.answer];
  return {
    case: c,
    verdict,
    calls,
    error: outcome.kind === "ai_error" ? outcome.detail : null,
    foreignWords: foreignWords(texts, seen),
  };
}

/** One run over every case, in the cases' order. */
async function runOnce(llm: Llm, cases: EvalCase[], run: number): Promise<CaseResult[]> {
  const results = new Map<string, CaseResult>();
  const queue = [...cases];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let c = queue.shift(); c; c = queue.shift()) {
        const result = await runCase(llm, c);
        const { statusMatch } = compareCase(c, result.verdict);
        console.log(
          `${run}: ${statusMatch ? "ok  " : "FAIL"} ${c.id}: ${result.verdict.status} (expected ${c.expected})`,
        );
        results.set(c.id, result);
      }
    }),
  );
  return cases.flatMap((c) => results.get(c.id) ?? []);
}

async function main(): Promise<void> {
  const cases = await loadCases();
  const llm = createAnthropicLlm({ model: GRADER_MODEL });
  const runs: CaseResult[][] = [];
  for (let run = 1; run <= RUNS; run++) runs.push(await runOnce(llm, cases, run));

  const date = new Date().toLocaleDateString("ru-RU", { timeZone: "Asia/Tashkent" });
  const report = renderReport(runs, { date, model: GRADER_MODEL, effort: EFFORT });
  const file = join(import.meta.dirname, "results.md");
  await writeFile(file, report);

  for (const [i, results] of runs.entries()) {
    const g = gate(results);
    console.log(
      `run ${i + 1}: ${g.matched}/${g.total} verdicts as expected, ${g.injectionAccepted} injection accepted`,
    );
  }
  const passed = allPassed(runs);
  console.log(`gate ${passed ? "passed" : "FAILED"} over ${RUNS} runs; report: ${file}`);
  if (!passed) process.exitCode = 1;
}

if (import.meta.main) await main();
