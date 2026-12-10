import type { LessonProgress } from "../db/queries.ts";

/** Silence after which a student gets a nudge, and the least time between two nudges to one student. */
export const NUDGE_AFTER_DAYS = 3;
/** Nudges about one lesson before the bot stops asking. */
export const NUDGES_PER_LESSON = 3;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface NudgeCandidate {
  studentId: number;
  tgId: number;
  lastActiveAt: Date;
  /** In lesson order. */
  lessons: LessonProgress[];
  nudges: { lessonId: number; sentAt: Date }[];
}

export interface Nudge {
  studentId: number;
  tgId: number;
  lesson: { id: number; position: number; title: string };
  /** The student has answered this lesson before: the nudge points at the feedback, not the assignment. */
  started: boolean;
}

/**
 * PLAN 11, stage 7: a student silent for three days, with a lesson they can work on (not passed, not waiting for the
 * curator), gets one nudge about the first such lesson; then none for three days, and none after three about it.
 */
export function selectNudge(candidate: NudgeCandidate, now: Date): Nudge | null {
  const waited = NUDGE_AFTER_DAYS * DAY_MS;
  if (now.getTime() - candidate.lastActiveAt.getTime() < waited) return null;
  if (candidate.nudges.some((n) => now.getTime() - n.sentAt.getTime() < waited)) return null;

  const lesson = candidate.lessons.find((l) => l.progress === "new" || l.progress === "in_progress");
  if (!lesson) return null;
  if (candidate.nudges.filter((n) => n.lessonId === lesson.id).length >= NUDGES_PER_LESSON) return null;

  return {
    studentId: candidate.studentId,
    tgId: candidate.tgId,
    lesson: { id: lesson.id, position: lesson.position, title: lesson.title },
    started: lesson.progress === "in_progress",
  };
}

const tashkentHour = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tashkent", hour: "numeric", hourCycle: "h23" });

/** Nudges go out from 10:00 to 20:00 Tashkent time: a reminder at night does more harm than good. */
export function isDaytime(now: Date): boolean {
  const hour = Number(tashkentHour.format(now));
  return hour >= 10 && hour < 20;
}
