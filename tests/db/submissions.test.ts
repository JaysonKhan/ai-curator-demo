import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { upsertStudent } from "../../src/db/queries.ts";
import { seedLessons } from "../../src/db/seed.ts";
import { messagesInLastHour, priorRevisions, requestCurator, saveGradedSubmission } from "../../src/db/submissions.ts";
import type { Status, Verdict } from "../../src/grading/verdict.ts";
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

function verdict(status: Status, reason: Verdict["reason"] = null): Verdict {
  const criteria = [
    { id: "next_step", title: "Шаг", required: true, met: status === "accepted", quote: null, note: "" },
  ];
  return { status, reason, criteria, flags: [], feedback: "Отзыв." };
}

async function save(studentId: number, position: number, status: Status, reason: Verdict["reason"] = null) {
  return saveGradedSubmission(sql, {
    studentId,
    lessonId: await lessonId(position),
    answer: "Ответ студента",
    verdict: verdict(status, reason),
    error: null,
    receivedAt: new Date(),
  });
}

async function student(tgId = 1) {
  return upsertStudent(sql, { tgId, name: "Анна" });
}

describe("saveGradedSubmission", () => {
  it("numbers attempts per student and lesson, from 1", async () => {
    const { id } = await student();
    expect((await save(id, 1, "revise")).attempt).toBe(1);
    expect((await save(id, 1, "accepted")).attempt).toBe(2);
    expect((await save(id, 2, "revise")).attempt).toBe(1);
  });

  it("keeps the verdict, the model's error, when the answer came in and when the feedback was ready", async () => {
    const { id: studentId } = await student();
    const receivedAt = new Date(Date.now() - 5_000);
    const { id } = await saveGradedSubmission(sql, {
      studentId,
      lessonId: await lessonId(1),
      answer: "Ответ студента",
      verdict: verdict("escalated", "ai_error"),
      error: "overloaded",
      receivedAt,
    });
    const [row] = await sql`select answer_text, ai_result, created_at, graded_at from submissions where id = ${id}`;
    expect(row?.answer_text).toBe("Ответ студента");
    expect(row?.ai_result).toMatchObject({ status: "escalated", reason: "ai_error", error: "overloaded" });
    expect(row?.created_at.getTime()).toBe(receivedAt.getTime());
    expect(row?.graded_at.getTime()).toBeGreaterThan(receivedAt.getTime());
  });

  it("takes all of a row's times from the app's clock, so a skewed database clock never gives a negative time", async () => {
    const { id: studentId } = await student();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.now() + 3_600_000); // the app's clock an hour ahead of the database's
      await save(studentId, 1, "revise");
    } finally {
      vi.useRealTimers();
    }
    const [row] = await sql`
      select graded_at >= created_at as graded_after, resolved_at >= created_at as resolved_after from submissions`;
    expect(row).toEqual({ graded_after: true, resolved_after: true });
  });

  it("marks accepted and returned answers as resolved by the AI, without queueing them", async () => {
    const { id: studentId } = await student();
    await save(studentId, 1, "accepted");
    await save(studentId, 2, "revise");
    const rows = await sql`select resolved_by, resolved_at is not null as resolved from submissions order by id`;
    expect(rows).toEqual([
      { resolved_by: "ai", resolved: true },
      { resolved_by: "ai", resolved: true },
    ]);
    expect(await sql`select id from curator_queue`).toHaveLength(0);
  });

  it("leaves an escalated answer open and queues it for a curator with the reason", async () => {
    const { id: studentId } = await student();
    const { id } = await save(studentId, 1, "escalated", "sensitive");
    const [submission] = await sql`select resolved_by, resolved_at from submissions where id = ${id}`;
    expect(submission).toEqual({ resolved_by: null, resolved_at: null });
    const queue = await sql`select student_id, kind, ref_id, reason, status from curator_queue`;
    expect(queue).toEqual([
      { student_id: studentId, kind: "submission", ref_id: id, reason: "sensitive", status: "open" },
    ]);
  });
});

describe("priorRevisions", () => {
  it("counts the AI's returns on this lesson since it last went to a curator", async () => {
    const { id: studentId } = await student();
    const lesson = await lessonId(1);
    await save(studentId, 1, "revise");
    await save(studentId, 1, "revise");
    await save(studentId, 2, "revise");
    expect(await priorRevisions(sql, studentId, lesson)).toBe(2);

    const { id: escalated } = await save(studentId, 1, "escalated", "stuck");
    expect(await priorRevisions(sql, studentId, lesson)).toBe(0);

    await sql`update submissions set status = 'curator_returned' where id = ${escalated}`;
    await save(studentId, 1, "revise");
    expect(await priorRevisions(sql, studentId, lesson)).toBe(1);
  });

  it("counts only answers returned on their criteria: too short, off topic and injection are not attempts", async () => {
    const { id: studentId } = await student();
    await save(studentId, 1, "revise", "too_short");
    await save(studentId, 1, "revise", "injection");
    await save(studentId, 1, "revise", "off_topic");
    await save(studentId, 1, "revise");
    expect(await priorRevisions(sql, studentId, await lessonId(1))).toBe(1);
  });
});

describe("requestCurator", () => {
  it("escalates the latest returned answer and queues it as requested", async () => {
    const { id: studentId } = await student();
    await save(studentId, 1, "revise");
    const { id } = await save(studentId, 1, "revise");

    expect(await requestCurator(sql, studentId, await lessonId(1))).toBe("escalated");
    const [submission] = await sql`select status, resolved_by from submissions where id = ${id}`;
    expect(submission).toEqual({ status: "escalated", resolved_by: null });
    expect(await sql`select ref_id, reason from curator_queue`).toEqual([{ ref_id: id, reason: "requested" }]);
  });

  it("does not queue the same answer twice", async () => {
    const { id: studentId } = await student();
    await save(studentId, 1, "revise");
    await requestCurator(sql, studentId, await lessonId(1));
    expect(await requestCurator(sql, studentId, await lessonId(1))).toBe("already");
    expect(await sql`select id from curator_queue`).toHaveLength(1);
  });

  it("has nothing to pass on without a returned answer", async () => {
    const { id: studentId } = await student();
    expect(await requestCurator(sql, studentId, await lessonId(1))).toBe("nothing");
    await save(studentId, 2, "accepted");
    expect(await requestCurator(sql, studentId, await lessonId(2))).toBe("nothing");
  });
});

describe("messagesInLastHour", () => {
  it("counts this student's answers and questions from the last hour", async () => {
    const { id: studentId } = await student();
    const { id: otherId } = await student(2);
    await save(studentId, 1, "revise");
    await save(studentId, 1, "revise");
    const { id: old } = await save(studentId, 2, "revise");
    await sql`update submissions set created_at = now() - interval '2 hours' where id = ${old}`;
    await save(otherId, 1, "revise");
    await sql`insert into messages (student_id, role, text) values (${studentId}, 'user', 'Вопрос')`;
    await sql`insert into messages (student_id, role, text) values (${studentId}, 'assistant', 'Ответ')`;
    expect(await messagesInLastHour(sql, studentId)).toBe(3);
  });
});
