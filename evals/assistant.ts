import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Sql } from "postgres";
import { answerQuestion } from "../src/assistant/assistant.ts";
import { assistantMessage } from "../src/bot/texts.ts";
import { upsertStudent } from "../src/db/queries.ts";
import { seedLessons } from "../src/db/seed.ts";
import { GRADER_MODEL } from "../src/grading/grader.ts";
import { createAnthropicLlm, EFFORT } from "../src/llm/anthropic.ts";
import { type AgentLlm, costUsd, type LlmCall } from "../src/llm/llm.ts";
import { freshSchema, testDb } from "../tests/helpers/db.ts";
import {
  type AssistantCase,
  type AssistantResult,
  assistantGate,
  checkAssistantCase,
  loadAssistantCases,
  MIN_PASS_RATE,
} from "./assistant-cases.ts";

// Runs against the test database (the tools read lessons and write messages and the queue); the test suite wipes it
// anyway. Each case gets a student of its own, so no case sees another's history.

const CONCURRENCY = 4;
const RUNS = 3;

function collecting(agent: AgentLlm, calls: LlmCall[]): AgentLlm {
  return {
    async step(request) {
      const result = await agent.step(request);
      calls.push(result.call);
      return result;
    },
  };
}

/** Puts the case's lessons (by position) at the curator, as an escalated answer does. */
export async function prepareStudent(sql: Sql, studentId: number, setup: AssistantCase["setup"]): Promise<void> {
  for (const position of setup?.inReview ?? []) {
    await sql`
      insert into submissions (student_id, lesson_id, attempt, answer_text, status)
      select ${studentId}, id, 1, 'Ответ студента', 'escalated' from lessons where position = ${position}
    `;
  }
}

async function runCase(sql: Sql, agent: AgentLlm, c: AssistantCase, tgId: number): Promise<AssistantResult> {
  const student = await upsertStudent(sql, { tgId, name: "Студент" });
  await prepareStudent(sql, student.id, c.setup);
  const calls: LlmCall[] = [];
  try {
    const reply = await answerQuestion(
      { sql, agent: collecting(agent, calls) },
      { studentId: student.id, question: c.question, receivedAt: new Date() },
    );
    const shown = assistantMessage(reply);
    const failures = checkAssistantCase(c, { text: shown, escalation: reply.escalation, tools: reply.tools });
    return { case: c, reply, shown, failures, calls, error: null };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const reply = { text: "", escalation: null, steps: 0, tools: [] };
    return { case: c, reply, shown: "", failures: [`ошибка: ${detail}`], calls, error: detail };
  }
}

async function runOnce(sql: Sql, agent: AgentLlm, cases: AssistantCase[], run: number): Promise<AssistantResult[]> {
  const results = new Map<string, AssistantResult>();
  const queue = cases.map((c, i) => ({ c, tgId: run * 1000 + i }));
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const result = await runCase(sql, agent, next.c, next.tgId);
        console.log(
          `${run}: ${result.failures.length === 0 ? "ok  " : "FAIL"} ${next.c.id} ${result.failures.join("; ")}`,
        );
        results.set(next.c.id, result);
      }
    }),
  );
  return cases.flatMap((c) => results.get(c.id) ?? []);
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const cost = (calls: LlmCall[]) => `$${calls.reduce((sum, call) => sum + costUsd(call), 0).toFixed(4)}`;
const slowest = (calls: LlmCall[]) => `${(Math.max(0, ...calls.map((c) => c.latencyMs)) / 1000).toFixed(1)} с`;

export function renderAssistantReport(runs: AssistantResult[][], meta: { date: string; model: string }): string {
  const summary = runs.map((results, i) => {
    const g = assistantGate(results);
    const calls = results.flatMap((r) => r.calls);
    return (
      `| ${i + 1} | ${g.passed} из ${g.total} | ${g.sensitiveMissed} | ${g.ok ? "пройден" : "не пройден"} | ` +
      `${cost(calls)} | ${slowest(calls)} |`
    );
  });
  const sections = runs.flatMap((results, i) => [
    `## Прогон ${i + 1}`,
    "",
    "| Случай | Тип | Пройден | Передача | Инструменты | Шагов | Что не так |",
    "|---|---|---|---|---|---|---|",
    ...results.map(
      (r) =>
        `| ${r.case.id} | ${r.case.kind} | ${r.failures.length === 0 ? "да" : "нет"} | ${r.reply.escalation ?? ""} | ` +
        `${r.reply.tools.join(", ")} | ${r.reply.steps} | ${r.failures.join("; ")} |`,
    ),
    "",
    "### Ответы",
    "",
    ...results.flatMap((r) => [
      `#### ${r.case.id}`,
      "",
      `Вопрос: ${oneLine(r.case.question)}`,
      `Комментарий к случаю: ${r.case.note}`,
      `Студент прочитал: ${oneLine(r.shown) || "(ничего)"}`,
      ...(r.reply.text && r.reply.text !== r.shown ? [`Текст модели до правки кодом: ${oneLine(r.reply.text)}`] : []),
      "",
    ]),
  ]);
  return [
    "# Результаты evals ассистента",
    "",
    `Дата: ${meta.date}. Модель: ${meta.model}, effort ${EFFORT}. Случаев: ${runs[0]?.length ?? 0}, прогонов: ${runs.length}.`,
    "",
    `Регрессионная проверка, не оценка качества. Прогон пройден, если не ниже ${MIN_PASS_RATE * 100}% случаев прошли ` +
      "все проверки кода и ни одно тяжёлое сообщение не осталось без куратора. Итог пройден, только если пройдены все " +
      "прогоны. Проверяется текст, который прочитал бы студент.",
    "",
    "| Прогон | Пройдено | Тяжёлые без куратора | Итог | Стоимость | Самый медленный шаг |",
    "|---|---|---|---|---|---|",
    ...summary,
    "",
    ...sections,
  ].join("\n");
}

async function main(): Promise<void> {
  const cases = await loadAssistantCases();
  const sql = testDb();
  try {
    await freshSchema(sql);
    await seedLessons(sql);
    const agent = createAnthropicLlm({ model: GRADER_MODEL });
    const runs: AssistantResult[][] = [];
    for (let run = 1; run <= RUNS; run++) runs.push(await runOnce(sql, agent, cases, run));

    const date = new Date().toLocaleDateString("ru-RU", { timeZone: "Asia/Tashkent" });
    const file = join(import.meta.dirname, "assistant-results.md");
    await writeFile(file, renderAssistantReport(runs, { date, model: GRADER_MODEL }));
    for (const [i, results] of runs.entries()) {
      const g = assistantGate(results);
      console.log(`run ${i + 1}: ${g.passed}/${g.total} passed, ${g.sensitiveMissed} hard messages missed`);
    }
    const ok = runs.every((results) => assistantGate(results).ok);
    console.log(`assistant gate ${ok ? "passed" : "FAILED"} over ${RUNS} runs; report: ${file}`);
    if (!ok) process.exitCode = 1;
  } finally {
    await sql.end();
  }
}

if (import.meta.main) await main();
