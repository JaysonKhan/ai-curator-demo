import type { Sql } from "postgres";
import type { Verdict } from "../grading/verdict.ts";

/**
 * The AI's `revise` verdicts on this lesson since it last went to a curator (escalated, or decided by one): the
 * `stuck` rule counts these, so a curator's return gives the student fresh attempts. Only returns on the criteria
 * count (reason null), as in `decide()`.
 */
export async function priorRevisions(sql: Sql, studentId: number, lessonId: number): Promise<number> {
  const [row] = await sql<{ n: number }[]>`
    select count(*) as n
    from submissions
    where student_id = ${studentId} and lesson_id = ${lessonId} and status = 'revise' and ai_result->>'reason' is null
      and attempt > (
        select coalesce(max(attempt), 0) from submissions
        where student_id = ${studentId} and lesson_id = ${lessonId}
          and status in ('escalated', 'curator_returned', 'curator_accepted')
      )
  `;
  return row?.n ?? 0;
}

/**
 * Stores a graded answer as the next attempt. The AI closes `accepted` and `revise` itself; an `escalated` answer
 * stays open and goes to the curator queue in the same transaction.
 */
export async function saveGradedSubmission(
  sql: Sql,
  input: {
    studentId: number;
    lessonId: number;
    answer: string;
    verdict: Verdict;
    /** The model's last failure, for an `ai_error` verdict. */
    error: string | null;
    receivedAt: Date;
  },
): Promise<{ id: number; attempt: number }> {
  const { studentId, lessonId, verdict } = input;
  // From the same clock as receivedAt: the database's may differ (WSL locally, another machine in production), and a
  // too-short answer is graded within milliseconds, so mixing the two clocks gave negative grading times.
  const gradedAt = new Date();
  return sql.begin(async (tx) => {
    const [row] = await tx<{ id: number; attempt: number }[]>`
      insert into submissions
        (student_id, lesson_id, attempt, answer_text, status, ai_result, created_at, graded_at, resolved_at, resolved_by)
      values (
        ${studentId}, ${lessonId},
        (select coalesce(max(attempt), 0) + 1 from submissions where student_id = ${studentId} and lesson_id = ${lessonId}),
        ${input.answer}, ${verdict.status}, ${tx.json({ ...verdict, error: input.error })}, ${input.receivedAt}, ${gradedAt},
        case when ${verdict.status} in ('accepted', 'revise') then ${gradedAt}::timestamptz end,
        case when ${verdict.status} in ('accepted', 'revise') then 'ai' end
      )
      returning id, attempt
    `;
    if (!row) throw new Error("insert returned no row");
    if (verdict.status === "escalated") {
      await tx`
        insert into curator_queue (student_id, kind, ref_id, reason)
        values (${studentId}, 'submission', ${row.id}, ${verdict.reason ?? "escalated"})
      `;
    }
    return row;
  });
}

/** The student pressed «Позвать куратора»: their latest answer on the lesson, if the AI returned it, goes to the queue. */
export async function requestCurator(
  sql: Sql,
  studentId: number,
  lessonId: number,
): Promise<"escalated" | "already" | "nothing"> {
  return sql.begin(async (tx): Promise<"escalated" | "already" | "nothing"> => {
    const [latest] = await tx<{ id: number; status: string }[]>`
      select id, status from submissions
      where student_id = ${studentId} and lesson_id = ${lessonId}
      order by attempt desc
      limit 1
      for update
    `;
    if (latest?.status === "escalated") return "already";
    if (latest?.status !== "revise") return "nothing";
    await tx`update submissions set status = 'escalated', resolved_at = null, resolved_by = null where id = ${latest.id}`;
    await tx`
      insert into curator_queue (student_id, kind, ref_id, reason)
      values (${studentId}, 'submission', ${latest.id}, 'requested')
    `;
    return "escalated";
  });
}

/** Answers and questions together: both cost a model call, and the hourly limit (PLAN 10) covers both. */
export async function messagesInLastHour(sql: Sql, studentId: number): Promise<number> {
  const [row] = await sql<{ n: number }[]>`
    select
      (select count(*) from submissions where student_id = ${studentId} and created_at > now() - interval '1 hour') +
      (select count(*) from messages
        where student_id = ${studentId} and role = 'user' and created_at > now() - interval '1 hour') as n
  `;
  return row?.n ?? 0;
}
