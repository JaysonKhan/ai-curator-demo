import type { Sql } from "postgres";
import type { Verdict } from "../grading/verdict.ts";

// The curator's side: the queue of hand-overs, their decisions and the panel's figures. Every figure is counted from
// the bot's own tables; nothing here is estimated except MINUTES_PER_REVIEW, which the panel marks as an assumption.

export type QueueKind = "submission" | "question";
export type CuratorAction = "accept" | "return" | "reply";

export interface QueueItem {
  id: number;
  kind: QueueKind;
  reason: string;
  created_at: Date;
  student_name: string;
  tg_id: number;
  /** For a submission: the lesson, the attempt, the answer and what the AI made of it. */
  lesson_id: number | null;
  lesson_title: string | null;
  attempt: number | null;
  answer_text: string | null;
  ai_result: (Verdict & { error: string | null }) | null;
  /** For a question: what the student asked. */
  question_text: string | null;
}

export async function openQueue(sql: Sql): Promise<QueueItem[]> {
  return sql<QueueItem[]>`
    select
      q.id, q.kind, q.reason, q.created_at, st.name as student_name, st.tg_id,
      l.id as lesson_id, l.title as lesson_title, s.attempt, s.answer_text, s.ai_result,
      m.text as question_text
    from curator_queue q
    join students st on st.id = q.student_id
    left join submissions s on q.kind = 'submission' and s.id = q.ref_id
    left join lessons l on l.id = s.lesson_id
    left join messages m on q.kind = 'question' and m.id = q.ref_id
    where q.status = 'open'
    order by q.created_at, q.id
  `;
}

/**
 * A hard message and a question get a reply, never a grade: accepting «Сил нет» as the assignment would close the
 * lesson for the wrong reason.
 */
export function allowedActions(item: { kind: QueueKind; reason: string }): CuratorAction[] {
  if (item.kind === "question" || item.reason === "sensitive") return ["reply"];
  return ["accept", "return"];
}

export interface Resolved {
  tgId: number;
  lesson: { id: number; title: string } | null;
  action: CuratorAction;
  comment: string | null;
}

/**
 * Closes a queue item with the curator's decision. A returned or answered submission becomes `curator_returned`, so
 * the lesson opens again and the `stuck` rule starts counting afresh. `gone` when the item is already closed: a
 * second click must not message the student twice.
 */
export async function resolveQueueItem(
  sql: Sql,
  id: number,
  action: CuratorAction,
  rawComment: string | null,
): Promise<Resolved | "gone" | "not_allowed" | "comment_required"> {
  const comment = rawComment?.trim() || null;
  return sql.begin(async (tx): Promise<Resolved | "gone" | "not_allowed" | "comment_required"> => {
    const [item] = await tx<{ kind: QueueKind; reason: string; ref_id: number; tg_id: number; status: string }[]>`
      select q.kind, q.reason, q.ref_id, q.status, st.tg_id
      from curator_queue q join students st on st.id = q.student_id
      where q.id = ${id}
      for update of q
    `;
    if (item?.status !== "open") return "gone";
    if (!allowedActions(item).includes(action)) return "not_allowed";
    if (action !== "accept" && comment === null) return "comment_required";

    // From the app's clock, like every other time the app writes (see saveGradedSubmission).
    const now = new Date();
    let lesson: Resolved["lesson"] = null;
    if (item.kind === "submission") {
      const status = action === "accept" ? "curator_accepted" : "curator_returned";
      const [row] = await tx<{ id: number; title: string }[]>`
        with updated as (
          update submissions set status = ${status}, resolved_at = ${now}, resolved_by = 'curator'
          where id = ${item.ref_id}
          returning lesson_id
        )
        select l.id, l.title from updated join lessons l on l.id = updated.lesson_id
      `;
      lesson = row ?? null;
    }
    await tx`
      update curator_queue set status = 'done', curator_comment = ${comment}, resolved_at = ${now} where id = ${id}
    `;
    return { tgId: item.tg_id, lesson, action, comment };
  });
}

export interface SubmissionRow {
  id: number;
  created_at: Date;
  student_name: string;
  lesson_position: number;
  lesson_title: string;
  attempt: number;
  status: string;
  reason: string | null;
  resolved_by: "ai" | "curator" | null;
  /** From the answer coming in to the AI's verdict. */
  ai_seconds: number | null;
}

export interface StudentRow {
  id: number;
  name: string;
  last_active_at: Date;
}

/** For the panel's «5 дней тишины» button: the student who just used the bot comes first. */
export async function listStudents(sql: Sql, limit = 50): Promise<StudentRow[]> {
  return sql<StudentRow[]>`select id, name, last_active_at from students order by last_active_at desc limit ${limit}`;
}

export async function recentSubmissions(sql: Sql, limit = 50): Promise<SubmissionRow[]> {
  return sql<SubmissionRow[]>`
    select
      s.id, s.created_at, st.name as student_name, l.position as lesson_position, l.title as lesson_title,
      s.attempt, s.status, s.ai_result->>'reason' as reason, s.resolved_by,
      extract(epoch from (s.graded_at - s.created_at))::float8 as ai_seconds
    from submissions s
    join students st on st.id = s.student_id
    join lessons l on l.id = s.lesson_id
    order by s.created_at desc, s.id desc
    limit ${limit}
  `;
}

export interface Metrics {
  answers: number;
  /** Closed by the AI alone, accepted or returned for rework. */
  autoClosed: number;
  /** Answers handed to a curator, by the queue reason. */
  escalated: number;
  escalatedByReason: { reason: string; n: number }[];
  medianAiSeconds: number | null;
  /** Model calls made to grade answers, and their average cost: one check is one call unless the grader retried. */
  gradeCalls: number;
  avgCostPerCheckUsd: number | null;
  /** autoClosed × minutesPerReview: the minutes are an assumption, shown as such. */
  savedMinutes: number;
  minutesPerReview: number;
  students: number;
  /** No message of any kind for more than three days. */
  inactiveStudents: number;
  nudgesSent: number;
  /** Nudges after which the student sent an answer within 48 hours. */
  nudgesReturned: number;
}

export async function metrics(sql: Sql, options: { minutesPerReview: number }): Promise<Metrics> {
  const [answers] = await sql<{ answers: number; auto_closed: number; median_ai_seconds: number | null }[]>`
    select
      count(*)::int as answers,
      (count(*) filter (where resolved_by = 'ai'))::int as auto_closed,
      percentile_cont(0.5) within group (order by extract(epoch from (graded_at - created_at)))::float8
        as median_ai_seconds
    from submissions
  `;
  const [calls] = await sql<{ n: number; avg: number | null }[]>`
    select count(*)::int as n, avg(cost_usd)::float8 as avg from llm_calls where purpose = 'grade'
  `;
  const byReason = await sql<{ reason: string; n: number }[]>`
    select reason, count(*)::int as n from curator_queue where kind = 'submission' group by reason order by reason
  `;
  const [people] = await sql<{ students: number; inactive: number; nudges: number; returned: number }[]>`
    select
      (select count(*)::int from students) as students,
      (select count(*)::int from students where last_active_at < now() - interval '3 days') as inactive,
      (select count(*)::int from nudges) as nudges,
      (select count(*)::int from nudges n where exists (
        select 1 from submissions s
        where s.student_id = n.student_id and s.created_at > n.sent_at and s.created_at <= n.sent_at + interval '48 hours'
      )) as returned
  `;
  const total = answers?.answers ?? 0;
  const autoClosed = answers?.auto_closed ?? 0;
  return {
    answers: total,
    autoClosed,
    escalated: byReason.reduce((sum, r) => sum + r.n, 0),
    escalatedByReason: byReason,
    medianAiSeconds: answers?.median_ai_seconds ?? null,
    gradeCalls: calls?.n ?? 0,
    avgCostPerCheckUsd: calls?.avg ?? null,
    savedMinutes: autoClosed * options.minutesPerReview,
    minutesPerReview: options.minutesPerReview,
    students: people?.students ?? 0,
    inactiveStudents: people?.inactive ?? 0,
    nudgesSent: people?.nudges ?? 0,
    nudgesReturned: people?.returned ?? 0,
  };
}
