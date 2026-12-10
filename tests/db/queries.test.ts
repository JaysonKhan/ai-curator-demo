import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getLesson, listLessonsWithProgress, setCurrentLesson, upsertStudent } from "../../src/db/queries.ts";
import { seedLessons } from "../../src/db/seed.ts";
import { freshSchema, testDb, truncateAll } from "../helpers/db.ts";

const sql = testDb();

beforeAll(() => freshSchema(sql));
beforeEach(async () => {
  await truncateAll(sql);
  await seedLessons(sql);
});
afterAll(() => sql.end());

async function lessonId(position: number): Promise<number> {
  const [row] = await sql`select id from lessons where position = ${position}`;
  if (!row) throw new Error(`no lesson ${position}`);
  return row.id;
}

async function submit(studentId: number, position: number, status: string, attempt = 1): Promise<void> {
  await sql`
    insert into submissions (student_id, lesson_id, attempt, answer_text, status)
    values (${studentId}, ${await lessonId(position)}, ${attempt}, 'ответ', ${status})
  `;
}

describe("upsertStudent", () => {
  it("creates a student on first contact", async () => {
    const student = await upsertStudent(sql, { tgId: 5_000_000_001, name: "Анна" });
    expect(student.tg_id).toBe(5_000_000_001);
    expect(student.name).toBe("Анна");
  });

  it("keeps the same row on later contact, refreshing name and last activity", async () => {
    const first = await upsertStudent(sql, { tgId: 77, name: "Анна" });
    await sql`update students set last_active_at = now() - interval '5 days' where id = ${first.id}`;
    const again = await upsertStudent(sql, { tgId: 77, name: "Анна К." });
    expect(again.id).toBe(first.id);
    expect(again.name).toBe("Анна К.");
    expect(again.last_active_at.getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it("tells a first contact from a later one", async () => {
    expect((await upsertStudent(sql, { tgId: 9, name: "А" })).created).toBe(true);
    expect((await upsertStudent(sql, { tgId: 9, name: "А" })).created).toBe(false);
  });
});

describe("setCurrentLesson", () => {
  it("remembers the lesson whose assignment the student opened, and forgets it", async () => {
    const student = await upsertStudent(sql, { tgId: 1, name: "А" });
    expect(student.current_lesson_id).toBeNull();
    const id = await lessonId(2);
    await setCurrentLesson(sql, student.id, id);
    expect((await upsertStudent(sql, { tgId: 1, name: "А" })).current_lesson_id).toBe(id);
    await setCurrentLesson(sql, student.id, null);
    expect((await upsertStudent(sql, { tgId: 1, name: "А" })).current_lesson_id).toBeNull();
  });
});

describe("listLessonsWithProgress", () => {
  it("shows every lesson as new for a new student, in course order", async () => {
    const student = await upsertStudent(sql, { tgId: 1, name: "А" });
    const list = await listLessonsWithProgress(sql, student.id);
    expect(list.map((l) => [l.position, l.progress])).toEqual([
      [1, "new"],
      [2, "new"],
      [3, "new"],
    ]);
  });

  it("derives progress from the student's own submissions", async () => {
    const student = await upsertStudent(sql, { tgId: 1, name: "А" });
    const other = await upsertStudent(sql, { tgId: 2, name: "Б" });
    await submit(student.id, 1, "revise", 1);
    await submit(student.id, 1, "accepted", 2);
    await submit(student.id, 2, "revise");
    await submit(student.id, 3, "escalated");
    await submit(other.id, 2, "accepted");

    const list = await listLessonsWithProgress(sql, student.id);
    expect(list.map((l) => l.progress)).toEqual(["done", "in_progress", "review"]);
  });

  it("counts a curator's acceptance as done and a curator's return as work to redo", async () => {
    const student = await upsertStudent(sql, { tgId: 1, name: "А" });
    await submit(student.id, 1, "curator_accepted");
    await submit(student.id, 2, "curator_returned");
    const list = await listLessonsWithProgress(sql, student.id);
    expect(list.map((l) => l.progress)).toEqual(["done", "in_progress", "new"]);
  });
});

describe("getLesson", () => {
  it("returns the lesson with its rubric as an array", async () => {
    const lesson = await getLesson(sql, await lessonId(1));
    expect(lesson?.position).toBe(1);
    expect(Array.isArray(lesson?.rubric)).toBe(true);
  });

  it("returns undefined for an unknown id", async () => {
    expect(await getLesson(sql, 999_999)).toBeUndefined();
  });
});
