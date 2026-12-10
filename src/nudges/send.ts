import type { InlineKeyboard } from "grammy";
import type { Logger } from "pino";
import type { Sql } from "postgres";
import { nudgeMessage } from "../bot/texts.ts";
import { listLessonsWithProgress } from "../db/queries.ts";
import { isDaytime, NUDGE_AFTER_DAYS, type NudgeCandidate, selectNudge } from "./select.ts";

export const NUDGE_INTERVAL_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface NudgeDeps {
  sql: Sql;
  logger: Logger;
  send: (tgId: number, text: string, keyboard: InlineKeyboard) => Promise<void>;
}

export interface NudgeResult {
  studentId: number;
  lessonId: number;
  delivered: boolean;
}

/** Students silent for three days (or the one asked for), with their lessons and past nudges. */
async function nudgeCandidates(sql: Sql, now: Date, studentId?: number): Promise<NudgeCandidate[]> {
  const cutoff = new Date(now.getTime() - NUDGE_AFTER_DAYS * DAY_MS);
  const students = await sql<{ id: number; tg_id: number; last_active_at: Date }[]>`
    select id, tg_id, last_active_at from students
    where last_active_at <= ${cutoff} ${studentId === undefined ? sql`` : sql`and id = ${studentId}`}
    order by id
  `;
  return Promise.all(
    students.map(async (s) => ({
      studentId: s.id,
      tgId: s.tg_id,
      lastActiveAt: s.last_active_at,
      lessons: await listLessonsWithProgress(sql, s.id),
      nudges: (
        await sql<{ lesson_id: number; sent_at: Date }[]>`
          select lesson_id, sent_at from nudges where student_id = ${s.id}
        `
      ).map((n) => ({ lessonId: n.lesson_id, sentAt: n.sent_at })),
    })),
  );
}

/** Records the nudge unless another round got there first: the student's row is locked while it checks. */
async function claim(sql: Sql, nudge: { studentId: number; lesson: { id: number } }, now: Date): Promise<boolean> {
  const since = new Date(now.getTime() - NUDGE_AFTER_DAYS * DAY_MS);
  return sql.begin(async (tx) => {
    await tx`select id from students where id = ${nudge.studentId} for update`;
    const recent = await tx`select 1 from nudges where student_id = ${nudge.studentId} and sent_at > ${since}`;
    if (recent.length > 0) return false;
    await tx`insert into nudges (student_id, lesson_id, sent_at) values (${nudge.studentId}, ${nudge.lesson.id}, ${now})`;
    return true;
  });
}

/**
 * Picks, records and sends the nudges due at `now`. A nudge Telegram refuses (the student blocked the bot) stays
 * recorded: it counts towards the limits, so the bot does not try again every hour.
 */
export async function sendNudges(deps: NudgeDeps, now: Date, options: { studentId?: number } = {}) {
  const results: NudgeResult[] = [];
  for (const candidate of await nudgeCandidates(deps.sql, now, options.studentId)) {
    const nudge = selectNudge(candidate, now);
    if (!nudge || !(await claim(deps.sql, nudge, now))) continue;
    const { text, keyboard } = nudgeMessage(nudge);
    const log = { studentId: nudge.studentId, lessonId: nudge.lesson.id };
    let delivered = true;
    try {
      await deps.send(nudge.tgId, text, keyboard);
      deps.logger.info(log, "nudge sent");
    } catch (error) {
      delivered = false;
      deps.logger.warn({ ...log, err: error }, "nudge not delivered");
    }
    results.push({ ...log, delivered });
  }
  return results;
}

/** The timer's round: nudges go out only in the daytime. */
export async function nudgeRound(deps: NudgeDeps, now: Date): Promise<NudgeResult[]> {
  return isDaytime(now) ? sendNudges(deps, now) : [];
}

/** Hourly rounds in the running process (one machine: fly.toml). Returns the function that stops them. */
export function startNudgeTimer(
  deps: NudgeDeps,
  intervalMs = NUDGE_INTERVAL_MS,
  clock: () => Date = () => new Date(),
): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    nudgeRound(deps, clock())
      .catch((error) => deps.logger.error({ err: error }, "nudge round failed"))
      .finally(() => {
        running = false;
      });
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

/** Demo only (the panel's button): the student's activity and past nudges move `days` back. */
export async function simulateSilence(sql: Sql, studentId: number, days: number): Promise<boolean> {
  return sql.begin(async (tx) => {
    const moved = await tx`
      update students set last_active_at = last_active_at - make_interval(days => ${days}::int) where id = ${studentId}
    `;
    if (moved.count === 0) return false;
    await tx`update nudges set sent_at = sent_at - make_interval(days => ${days}::int) where student_id = ${studentId}`;
    return true;
  });
}
