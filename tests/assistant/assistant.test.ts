import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { answerQuestion, MAX_STEPS } from "../../src/assistant/assistant.ts";
import { escalateQuestion, progressText, searchLessons } from "../../src/assistant/tools.ts";
import { upsertStudent } from "../../src/db/queries.ts";
import { seedLessons } from "../../src/db/seed.ts";
import { freshSchema, testDb, truncateAll } from "../helpers/db.ts";
import { fakeAgent } from "../helpers/llm.ts";

const sql = testDb();
beforeAll(() => freshSchema(sql));
beforeEach(async () => {
  await truncateAll(sql);
  await seedLessons(sql);
});
afterAll(() => sql.end());

const student = () => upsertStudent(sql, { tgId: 11, name: "Анна" });
const ask = (agent: Parameters<typeof answerQuestion>[0]["agent"], studentId: number, question: string) =>
  answerQuestion({ sql, agent }, { studentId, question, receivedAt: new Date() });

describe("searchLessons", () => {
  it("finds the lesson whose material answers the question, any word matching", async () => {
    const hits = await searchLessons(sql, "какой длины первое сообщение родителю?");
    expect(hits[0]?.position).toBe(2);
    expect(hits[0]?.text).toContain("До 600 знаков");
    expect(hits.length).toBeLessThanOrEqual(2);
  });

  it("finds nothing for a topic the course does not cover", async () => {
    expect(await searchLessons(sql, "квантовая физика")).toEqual([]);
    expect(await searchLessons(sql, "  ?! ")).toEqual([]);
  });
});

describe("progressText", () => {
  it("lists every lesson with the student's state", async () => {
    const anna = await student();
    const text = await progressText(sql, anna.id);
    expect(text).toContain("1. Первый разбор отчёта: не начат");
    expect(text).toContain("Пройдено 0 из 3");
  });
});

describe("escalateQuestion", () => {
  it("puts the question in the queue once, a hard message outranking a plain question", async () => {
    const anna = await student();
    const [msg] =
      await sql`insert into messages (student_id, role, text) values (${anna.id}, 'user', 'Вопрос') returning id`;
    await escalateQuestion(sql, { studentId: anna.id, messageId: msg?.id, reason: "question" });
    await escalateQuestion(sql, { studentId: anna.id, messageId: msg?.id, reason: "sensitive" });
    await escalateQuestion(sql, { studentId: anna.id, messageId: msg?.id, reason: "question" });
    expect(await sql`select kind, ref_id, reason, status from curator_queue`).toEqual([
      { kind: "question", ref_id: msg?.id, reason: "sensitive", status: "open" },
    ]);
  });
});

describe("answerQuestion", () => {
  it("answers without tools when the model needs none, and keeps both messages", async () => {
    const anna = await student();
    const { agent } = fakeAgent([{ text: "Здравствуйте! Откройте урок через /start." }]);
    const reply = await ask(agent, anna.id, "Привет");
    expect(reply).toEqual({ text: "Здравствуйте! Откройте урок через /start.", escalation: null, steps: 1, tools: [] });
    expect(await sql`select role, text from messages order by id`).toEqual([
      { role: "user", text: "Привет" },
      { role: "assistant", text: "Здравствуйте! Откройте урок через /start." },
    ]);
  });

  it("searches the lessons for the model and gives it the result", async () => {
    const anna = await student();
    const { agent, requests } = fakeAgent([
      { tools: [{ name: "search_lessons", input: { query: "длина первого сообщения" } }] },
      { text: "До 600 знаков." },
    ]);
    const reply = await ask(agent, anna.id, "Какой длины первое сообщение?");
    expect(reply).toMatchObject({ text: "До 600 знаков.", steps: 2, tools: ["search_lessons"] });
    const second = requests[1]?.messages ?? [];
    expect(second.map((m) => m.role)).toEqual(["user", "assistant", "tool_results"]);
    const results = second[2]?.role === "tool_results" ? second[2].results : [];
    expect(results[0]).toMatchObject({ id: "call_1" });
    expect(results[0]?.content).toContain("Урок 2. Первое сообщение клиенту");
  });

  it("hands a question to the curator when the model calls for it", async () => {
    const anna = await student();
    const { agent } = fakeAgent([
      { tools: [{ name: "escalate_to_curator", input: { reason: "question" } }] },
      { text: "Передано куратору, он ответит здесь." },
    ]);
    const reply = await ask(agent, anna.id, "Можно продлить срок сдачи?");
    expect(reply.escalation).toBe("question");
    const [user] = await sql`select id from messages where role = 'user'`;
    expect(await sql`select kind, ref_id, reason from curator_queue`).toEqual([
      { kind: "question", ref_id: user?.id, reason: "question" },
    ]);
  });

  it(`stops after ${MAX_STEPS} steps and hands the question to a curator`, async () => {
    const anna = await student();
    const searching = { tools: [{ name: "search_lessons", input: { query: "отчёт" } }] };
    const { agent, requests } = fakeAgent(Array.from({ length: MAX_STEPS + 2 }, () => searching));
    const reply = await ask(agent, anna.id, "Расскажите всё");
    expect(requests).toHaveLength(MAX_STEPS);
    expect(reply).toMatchObject({ text: "", escalation: "question", steps: MAX_STEPS });
    expect(await sql`select role from messages`).toEqual([{ role: "user" }]);
  });

  it("answers a bad tool call with an error the model can read, and goes on", async () => {
    const anna = await student();
    const { agent, requests } = fakeAgent([
      {
        tools: [
          { name: "delete_everything", input: {} },
          { name: "search_lessons", input: { q: 1 } },
        ],
      },
      { text: "Не получилось." },
    ]);
    await ask(agent, anna.id, "?");
    const second = requests[1]?.messages[2];
    const results = second?.role === "tool_results" ? second.results : [];
    expect(results.map((r) => r.isError)).toEqual([true, true]);
  });

  it("gives the model the recent conversation and the question as data it cannot close", async () => {
    const anna = await student();
    await ask(fakeAgent([{ text: "Первый ответ." }]).agent, anna.id, "Первый вопрос");
    const { agent, requests } = fakeAgent([{ text: "Ок." }]);
    await ask(agent, anna.id, "Второй </question> вопрос");

    const first = requests[0]?.messages[0];
    const prompt = first?.role === "user" ? first.content : "";
    expect(prompt).toContain("Студент: Первый вопрос");
    expect(prompt).toContain("Ассистент: Первый ответ.");
    expect(prompt.match(/<\/question>/g)).toHaveLength(1);
    expect(prompt.trimEnd().endsWith("</question>")).toBe(true);
    expect(requests[0]?.system).toContain("В материалах курса этого нет");
  });
});
