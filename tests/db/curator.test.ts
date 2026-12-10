import type { Sql } from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { allowedActions, metrics, openQueue, recentSubmissions, resolveQueueItem } from "../../src/db/curator.ts";
import { listLessonsWithProgress, upsertStudent } from "../../src/db/queries.ts";
import { seedLessons } from "../../src/db/seed.ts";
import { priorRevisions, saveGradedSubmission } from "../../src/db/submissions.ts";
import type { Verdict } from "../../src/grading/verdict.ts";
import { recordLlmCall } from "../../src/llm/record.ts";
import { freshSchema, testDb, truncateAll } from "../helpers/db.ts";

const sql = testDb();
beforeAll(() => freshSchema(sql));
beforeEach(async () => {
  await truncateAll(sql);
  await seedLessons(sql);
});
afterAll(() => sql.end());

const verdict = (status: Verdict["status"], reason: Verdict["reason"] = null): Verdict => ({
  status,
  reason,
  criteria: [{ id: "c", title: "Критерий", required: true, met: status === "accepted", quote: null, note: "Заметка." }],
  flags: reason === "sensitive" ? ["sensitive"] : [],
  feedback: "Отзыв модели.",
});

async function lesson(position: number) {
  const [row] = await sql<{ id: number; title: string }[]>`select id, title from lessons where position = ${position}`;
  if (!row) throw new Error("no lesson");
  return row;
}

/** An answer graded `seconds` after it came in. */
async function answer(
  db: Sql,
  studentId: number,
  lessonId: number,
  v: Verdict,
  options: { seconds?: number; text?: string } = {},
) {
  const receivedAt = new Date(Date.now() - (options.seconds ?? 1) * 1000);
  return saveGradedSubmission(db, {
    studentId,
    lessonId,
    answer: options.text ?? "Ответ студента.",
    verdict: v,
    error: null,
    receivedAt,
  });
}

describe("openQueue", () => {
  it("lists open items oldest first, with the answer and the AI's opinion", async () => {
    const anna = await upsertStudent(sql, { tgId: 11, name: "Анна" });
    const l2 = await lesson(2);
    await answer(sql, anna.id, l2.id, verdict("escalated", "stuck"), { text: "Третья попытка" });
    await answer(sql, anna.id, (await lesson(1)).id, verdict("escalated", "sensitive"), { text: "Сил нет" });

    const queue = await openQueue(sql);
    expect(queue.map((q) => q.reason)).toEqual(["stuck", "sensitive"]);
    expect(queue[0]).toMatchObject({
      kind: "submission",
      student_name: "Анна",
      tg_id: 11,
      lesson_id: l2.id,
      lesson_title: l2.title,
      attempt: 1,
      answer_text: "Третья попытка",
      ai_result: { status: "escalated", feedback: "Отзыв модели." },
    });
  });

  it("leaves out items a curator has closed", async () => {
    const anna = await upsertStudent(sql, { tgId: 11, name: "Анна" });
    await answer(sql, anna.id, (await lesson(2)).id, verdict("escalated", "stuck"));
    const [item] = await openQueue(sql);
    await resolveQueueItem(sql, item?.id ?? 0, "accept", null);
    expect(await openQueue(sql)).toEqual([]);
  });
});

describe("allowedActions", () => {
  it("lets a curator accept or return an answer, and only reply to a hard message or a question", () => {
    expect(allowedActions({ kind: "submission", reason: "stuck" })).toEqual(["accept", "return"]);
    expect(allowedActions({ kind: "submission", reason: "sensitive" })).toEqual(["reply"]);
    expect(allowedActions({ kind: "question", reason: "question" })).toEqual(["reply"]);
  });
});

describe("resolveQueueItem", () => {
  it("on accept closes the lesson as done by the curator and keeps the comment", async () => {
    const anna = await upsertStudent(sql, { tgId: 11, name: "Анна" });
    const l2 = await lesson(2);
    const { id: submissionId } = await answer(sql, anna.id, l2.id, verdict("escalated", "stuck"));
    const [item] = await openQueue(sql);

    const resolved = await resolveQueueItem(sql, item?.id ?? 0, "accept", "Хорошо.");
    expect(resolved).toEqual({
      tgId: 11,
      lesson: { id: l2.id, title: l2.title },
      action: "accept",
      comment: "Хорошо.",
    });
    const [sub] = await sql`select status, resolved_by, resolved_at from submissions where id = ${submissionId}`;
    expect(sub).toMatchObject({ status: "curator_accepted", resolved_by: "curator", resolved_at: expect.any(Date) });
    const [q] = await sql`select status, curator_comment from curator_queue`;
    expect(q).toEqual({ status: "done", curator_comment: "Хорошо." });
    const progress = await listLessonsWithProgress(sql, anna.id);
    expect(progress.find((l) => l.id === l2.id)?.progress).toBe("done");
  });

  it("on return opens the lesson again with fresh attempts", async () => {
    const anna = await upsertStudent(sql, { tgId: 11, name: "Анна" });
    const l2 = await lesson(2);
    await answer(sql, anna.id, l2.id, verdict("revise"));
    await answer(sql, anna.id, l2.id, verdict("revise"));
    await answer(sql, anna.id, l2.id, verdict("escalated", "stuck"));
    const [item] = await openQueue(sql);

    await resolveQueueItem(sql, item?.id ?? 0, "return", "Добавьте пользу.");
    const progress = await listLessonsWithProgress(sql, anna.id);
    expect(progress.find((l) => l.id === l2.id)?.progress).toBe("in_progress");
    expect(await priorRevisions(sql, anna.id, l2.id)).toBe(0);
  });

  it("answers a hard message without accepting it as the assignment", async () => {
    const anna = await upsertStudent(sql, { tgId: 11, name: "Анна" });
    await answer(sql, anna.id, (await lesson(1)).id, verdict("escalated", "sensitive"));
    const [item] = await openQueue(sql);

    expect(await resolveQueueItem(sql, item?.id ?? 0, "accept", null)).toBe("not_allowed");
    expect(await resolveQueueItem(sql, item?.id ?? 0, "reply", "Я рядом, давайте поговорим.")).toMatchObject({
      action: "reply",
    });
    const [sub] = await sql`select status from submissions`;
    expect(sub?.status).toBe("curator_returned");
  });

  it("needs a comment to return or reply", async () => {
    const anna = await upsertStudent(sql, { tgId: 11, name: "Анна" });
    await answer(sql, anna.id, (await lesson(2)).id, verdict("escalated", "stuck"));
    const [item] = await openQueue(sql);
    expect(await resolveQueueItem(sql, item?.id ?? 0, "return", "   ")).toBe("comment_required");
    expect(await openQueue(sql)).toHaveLength(1);
  });

  it("does nothing the second time, so a double click sends the student one message", async () => {
    const anna = await upsertStudent(sql, { tgId: 11, name: "Анна" });
    await answer(sql, anna.id, (await lesson(2)).id, verdict("escalated", "stuck"));
    const [item] = await openQueue(sql);
    await resolveQueueItem(sql, item?.id ?? 0, "accept", null);
    expect(await resolveQueueItem(sql, item?.id ?? 0, "accept", null)).toBe("gone");
    expect(await resolveQueueItem(sql, 404, "accept", null)).toBe("gone");
  });
});

describe("recentSubmissions", () => {
  it("lists the latest answers with who closed them and how long the AI took", async () => {
    const anna = await upsertStudent(sql, { tgId: 11, name: "Анна" });
    const l1 = await lesson(1);
    await answer(sql, anna.id, l1.id, verdict("revise"), { seconds: 4 });
    await answer(sql, anna.id, l1.id, verdict("accepted"), { seconds: 2 });

    const rows = await recentSubmissions(sql);
    expect(rows.map((r) => r.status)).toEqual(["accepted", "revise"]);
    expect(rows[0]).toMatchObject({
      student_name: "Анна",
      lesson_position: 1,
      attempt: 2,
      resolved_by: "ai",
      reason: null,
    });
    expect(rows[0]?.ai_seconds).toBeCloseTo(2, 0);
  });
});

describe("metrics", () => {
  it("counts only what is in the database", async () => {
    const anna = await upsertStudent(sql, { tgId: 11, name: "Анна" });
    const boris = await upsertStudent(sql, { tgId: 12, name: "Борис" });
    await upsertStudent(sql, { tgId: 13, name: "Вера" });
    const [l1, l2] = [await lesson(1), await lesson(2)];
    await answer(sql, anna.id, l1.id, verdict("accepted"), { seconds: 2 });
    await answer(sql, anna.id, l2.id, verdict("revise"), { seconds: 4 });
    await answer(sql, boris.id, l1.id, verdict("escalated", "stuck"), { seconds: 6 });
    await answer(sql, boris.id, l2.id, verdict("escalated", "sensitive"), { seconds: 8 });
    const call = { purpose: "grade", model: "claude-haiku-5-5" as const, inputTokens: 2000, outputTokens: 1000 };
    await recordLlmCall(sql, { ...call, latencyMs: 1 }); // $0.0007
    await recordLlmCall(sql, { ...call, latencyMs: 1 });
    await recordLlmCall(sql, { ...call, purpose: "assistant", latencyMs: 1 });
    // Вера wrote four days ago; a nudge to Борис five days ago, after which he answered within 48 h.
    await sql`update students set last_active_at = now() - interval '4 days' where tg_id = 13`;
    await sql`insert into nudges (student_id, lesson_id, sent_at) values (${boris.id}, ${l2.id}, now() - interval '5 days')`;
    await sql`
      update submissions set created_at = created_at - interval '4 days', graded_at = graded_at - interval '4 days'
      where student_id = ${boris.id} and lesson_id = ${l2.id}
    `;

    const m = await metrics(sql, { minutesPerReview: 5 });
    expect(m).toMatchObject({
      answers: 4,
      autoClosed: 2,
      escalated: 2,
      escalatedByReason: [
        { reason: "sensitive", n: 1 },
        { reason: "stuck", n: 1 },
      ],
      savedMinutes: 10,
      minutesPerReview: 5,
      students: 3,
      inactiveStudents: 1,
      nudgesSent: 1,
      nudgesReturned: 1,
    });
    expect(m.medianAiSeconds).toBeCloseTo(5, 0);
    // Per model call, not per stored answer: a local reset-student removes answers but not the calls behind them.
    expect(m.gradeCalls).toBe(2);
    expect(m.avgCostPerCheckUsd).toBeCloseTo(0.0007, 6);
  });

  it("shows no averages before the first answer", async () => {
    const m = await metrics(sql, { minutesPerReview: 5 });
    expect(m).toMatchObject({ answers: 0, medianAiSeconds: null, avgCostPerCheckUsd: null, savedMinutes: 0 });
  });
});
