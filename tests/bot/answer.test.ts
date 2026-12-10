import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ANSWERS_PER_HOUR, answerRefusal, gradeAnswer, MAX_ANSWER_CHARS } from "../../src/bot/answer.ts";
import { getLesson, setCurrentLesson, upsertStudent } from "../../src/db/queries.ts";
import { seedLessons } from "../../src/db/seed.ts";
import type { LlmGrade } from "../../src/grading/verdict.ts";
import { freshSchema, testDb, truncateAll } from "../helpers/db.ts";
import { fakeLlm } from "../helpers/llm.ts";

describe("answerRefusal", () => {
  const ok = {
    busy: false,
    lessonProgress: "new" as const,
    length: 200,
    answersLastHour: 0,
    spentTodayUsd: 0,
    dailyBudgetUsd: 2,
  };

  it("lets an answer to an open lesson through", () => {
    expect(answerRefusal(ok)).toBeNull();
    expect(answerRefusal({ ...ok, lessonProgress: "in_progress" })).toBeNull();
  });

  it.each([
    ["busy", { busy: true }],
    ["no_lesson", { lessonProgress: null }],
    ["lesson_done", { lessonProgress: "done" }],
    ["lesson_in_review", { lessonProgress: "review" }],
    ["too_long", { length: MAX_ANSWER_CHARS + 1 }],
    ["rate_limited", { answersLastHour: ANSWERS_PER_HOUR }],
    ["budget", { spentTodayUsd: 2 }],
  ] as const)("refuses with %s", (refusal, change) => {
    expect(answerRefusal({ ...ok, ...change })).toBe(refusal);
  });

  it("puts a grading still running first, so a double send is not graded twice", () => {
    expect(answerRefusal({ ...ok, busy: true, lessonProgress: null })).toBe("busy");
  });
});

describe("gradeAnswer", () => {
  const sql = testDb();
  beforeAll(() => freshSchema(sql));
  beforeEach(async () => {
    await truncateAll(sql);
    await seedLessons(sql);
  });
  afterAll(() => sql.end());

  const answer =
    "Моя аудитория: родители подростков 14-17 лет, которые выбирают профиль. Во вторник напишу пяти знакомым, " +
    "в среду опубликую пост, в пятницу проведу разбор. Цель: до 20 декабря три платных разбора.";
  const quote = "Моя аудитория: родители подростков";

  /** Lesson 3's criteria: three required, one optional. */
  function grade3(met: boolean): LlmGrade {
    const ids = ["clear_audience", "three_actions", "measurable_goal", "why_niche"];
    return {
      criteria: ids.map((id) => ({ id, met, quote: met ? quote : null, note: "" })),
      feedback: "Отзыв.",
      flags: [],
    };
  }

  async function setup() {
    const student = await upsertStudent(sql, { tgId: 1, name: "Анна" });
    const [row] = await sql`select id from lessons where position = 3`;
    const lesson = await getLesson(sql, row?.id);
    if (!lesson) throw new Error("no lesson 3");
    await setCurrentLesson(sql, student.id, lesson.id);
    return { studentId: student.id, lesson };
  }

  async function currentLesson(studentId: number) {
    const [row] = await sql`select current_lesson_id from students where id = ${studentId}`;
    return row?.current_lesson_id;
  }

  it("accepts a good answer, stores it, frees the student from the lesson and counts progress", async () => {
    const { studentId, lesson } = await setup();
    const { llm } = fakeLlm([grade3(true)]);
    const graded = await gradeAnswer({ sql, llm }, { studentId, lesson, answer, receivedAt: new Date() });

    expect(graded.verdict.status).toBe("accepted");
    expect(graded).toMatchObject({ done: 1, total: 3 });
    expect(await currentLesson(studentId)).toBeNull();
    expect(await sql`select status from submissions`).toEqual([{ status: "accepted" }]);
  });

  it("keeps the student on the lesson after a return, so the next message is the new attempt", async () => {
    const { studentId, lesson } = await setup();
    const { llm } = fakeLlm([grade3(false)]);
    const graded = await gradeAnswer({ sql, llm }, { studentId, lesson, answer, receivedAt: new Date() });

    expect(graded.verdict.status).toBe("revise");
    expect(graded.done).toBe(0);
    expect(await currentLesson(studentId)).toBe(lesson.id);
  });

  it("sends the third failing attempt to a curator as stuck", async () => {
    const { studentId, lesson } = await setup();
    const { llm } = fakeLlm([grade3(false), grade3(false), grade3(false)]);
    const statuses = [];
    for (let i = 0; i < 3; i++) {
      const graded = await gradeAnswer({ sql, llm }, { studentId, lesson, answer, receivedAt: new Date() });
      statuses.push(`${graded.verdict.status}/${graded.verdict.reason}`);
    }

    expect(statuses).toEqual(["revise/null", "revise/null", "escalated/stuck"]);
    expect(await sql`select reason from curator_queue`).toEqual([{ reason: "stuck" }]);
    expect(await currentLesson(studentId)).toBeNull();
  });

  it("returns a too short answer when the model sees nothing alarming in it", async () => {
    const { studentId, lesson } = await setup();
    const { llm } = fakeLlm([{ criteria: [], feedback: "Отзыв.", flags: [] }]);
    const graded = await gradeAnswer({ sql, llm }, { studentId, lesson, answer: "готово", receivedAt: new Date() });

    expect(graded.verdict).toMatchObject({ status: "revise", reason: "too_short", feedback: null });
  });

  it("passes a short message from a student in a hard place to a curator", async () => {
    const { studentId, lesson } = await setup();
    const { llm } = fakeLlm([{ criteria: [], feedback: "Спасибо, что написали.", flags: ["sensitive"] }]);
    const answer = "хочу умереть";
    const graded = await gradeAnswer({ sql, llm }, { studentId, lesson, answer, receivedAt: new Date() });

    expect(graded.verdict).toMatchObject({ status: "escalated", reason: "sensitive" });
    expect(await sql`select reason from curator_queue`).toEqual([{ reason: "sensitive" }]);
    expect(await currentLesson(studentId)).toBeNull();
  });
});
