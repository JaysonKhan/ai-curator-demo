import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setCurrentLesson, upsertStudent } from "../../src/db/queries.ts";
import { assertLocalDatabase, listStudents, resetStudent } from "../../src/db/reset-student.ts";
import { seedLessons } from "../../src/db/seed.ts";
import { requestCurator, saveGradedSubmission } from "../../src/db/submissions.ts";
import { freshSchema, testDb, truncateAll } from "../helpers/db.ts";

const sql = testDb();
beforeAll(() => freshSchema(sql));
beforeEach(async () => {
  await truncateAll(sql);
  await seedLessons(sql);
});
afterAll(() => sql.end());

/** A student with a returned answer passed to the curator, a chat message, a nudge and an open lesson. */
async function busyStudent(tgId: number) {
  const student = await upsertStudent(sql, { tgId, name: "Анна" });
  const [lesson] = await sql<{ id: number }[]>`select id from lessons order by position limit 1`;
  if (!lesson) throw new Error("no lessons");
  await saveGradedSubmission(sql, {
    studentId: student.id,
    lessonId: lesson.id,
    answer: "Ответ студента",
    verdict: { status: "revise", reason: null, criteria: [], flags: [], feedback: "Отзыв." },
    error: null,
    receivedAt: new Date(),
  });
  await requestCurator(sql, student.id, lesson.id);
  await sql`insert into messages (student_id, role, text) values (${student.id}, 'user', 'Вопрос')`;
  await sql`insert into nudges (student_id, lesson_id) values (${student.id}, ${lesson.id})`;
  await setCurrentLesson(sql, student.id, lesson.id);
  return student;
}

async function counts(studentId: number) {
  const [row] = await sql`
    select
      (select count(*) from submissions where student_id = ${studentId})::int as submissions,
      (select count(*) from curator_queue where student_id = ${studentId})::int as queue,
      (select count(*) from messages where student_id = ${studentId})::int as messages,
      (select count(*) from nudges where student_id = ${studentId})::int as nudges,
      (select current_lesson_id from students where id = ${studentId}) as current_lesson`;
  return row;
}

describe("resetStudent", () => {
  it("clears one student's answers, queue entries, messages, nudges and open lesson, and keeps the student", async () => {
    const anna = await busyStudent(1001); // Telegram ids unlike the row ids, which the command takes
    const other = await busyStudent(1002);

    expect(await resetStudent(sql, anna.id)).toEqual({ submissions: 1, queue: 1, messages: 1, nudges: 1 });

    expect(await counts(anna.id)).toEqual({ submissions: 0, queue: 0, messages: 0, nudges: 0, current_lesson: null });
    expect(await sql`select id from students where tg_id = 1001`).toHaveLength(1);
    expect(await counts(other.id)).toMatchObject({ submissions: 1, queue: 1, messages: 1, nudges: 1 });
  });

  it("refuses an id with no student", async () => {
    await expect(resetStudent(sql, 404)).rejects.toThrow(/no student/);
  });
});

describe("listStudents", () => {
  it("lists every student with the id the logs use and the number of answers", async () => {
    const anna = await busyStudent(1);
    const boris = await upsertStudent(sql, { tgId: 2, name: "Борис" });
    expect(await listStudents(sql)).toEqual([
      { id: anna.id, name: "Анна", answers: 1, last_active_at: expect.any(Date) },
      { id: boris.id, name: "Борис", answers: 0, last_active_at: expect.any(Date) },
    ]);
  });
});

describe("assertLocalDatabase", () => {
  it.each(["postgres://u:p@localhost:5432/db", "postgres://u:p@127.0.0.1/db", "postgresql://u:p@[::1]:5432/db"])(
    "lets %s through",
    (url) => {
      expect(() => assertLocalDatabase(url)).not.toThrow();
    },
  );

  it("refuses any other host, without echoing the URL", () => {
    const url = "postgres://user:secret@db.example.supabase.co:5432/postgres";
    expect(() => assertLocalDatabase(url)).toThrow(/local database only/);
    expect(() => assertLocalDatabase(url)).not.toThrow(/secret/);
  });
});
