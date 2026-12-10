import type { Sql } from "postgres";
import { type Lesson, listLessonsWithProgress, type Progress, setCurrentLesson } from "../db/queries.ts";
import { priorRevisions, saveGradedSubmission } from "../db/submissions.ts";
import { grade } from "../grading/grader.ts";
import { decide, type Verdict } from "../grading/verdict.ts";
import type { Llm } from "../llm/llm.ts";

/** PLAN 10: the bot is public, so answers are capped in size and per student per hour. */
export const MAX_ANSWER_CHARS = 4000;
export const ANSWERS_PER_HOUR = 20;

export type Refusal =
  | "busy"
  | "no_lesson"
  | "lesson_done"
  | "lesson_in_review"
  | "too_long"
  | "rate_limited"
  | "budget";

/** Why a text message will not be graded, or null when it will. */
export function answerRefusal(state: {
  /** A previous answer from this student is still being graded. */
  busy: boolean;
  /** Progress on the student's current lesson; null when no lesson is open. */
  lessonProgress: Progress | null;
  length: number;
  /** Answers and questions together. */
  answersLastHour: number;
  spentTodayUsd: number;
  dailyBudgetUsd: number;
}): Refusal | null {
  if (state.busy) return "busy";
  if (state.lessonProgress === null) return "no_lesson";
  if (state.lessonProgress === "done") return "lesson_done";
  if (state.lessonProgress === "review") return "lesson_in_review";
  if (state.length > MAX_ANSWER_CHARS) return "too_long";
  if (state.answersLastHour >= ANSWERS_PER_HOUR) return "rate_limited";
  if (state.spentTodayUsd >= state.dailyBudgetUsd) return "budget";
  return null;
}

export type QuestionRefusal = Extract<Refusal, "busy" | "too_long" | "rate_limited" | "budget">;

/** Why a free-form message will not go to the assistant, or null when it will. Same limits as for answers. */
export function questionRefusal(state: {
  busy: boolean;
  length: number;
  messagesLastHour: number;
  spentTodayUsd: number;
  dailyBudgetUsd: number;
}): QuestionRefusal | null {
  if (state.busy) return "busy";
  if (state.length > MAX_ANSWER_CHARS) return "too_long";
  if (state.messagesLastHour >= ANSWERS_PER_HOUR) return "rate_limited";
  if (state.spentTodayUsd >= state.dailyBudgetUsd) return "budget";
  return null;
}

export interface Graded {
  verdict: Verdict;
  /** Lessons done out of all, after this answer. */
  done: number;
  total: number;
}

/** Grades an answer, stores it (queueing it if escalated) and moves the student on unless it came back for rework. */
export async function gradeAnswer(
  deps: { sql: Sql; llm: Llm },
  input: { studentId: number; lesson: Lesson; answer: string; receivedAt: Date },
): Promise<Graded> {
  const { sql, llm } = deps;
  const { studentId, lesson, answer } = input;
  const prior = await priorRevisions(sql, studentId, lesson.id);
  const outcome = await grade(llm, lesson, answer);
  const verdict = decide({ rubric: lesson.rubric, answer, outcome, priorRevisions: prior });
  const error = outcome.kind === "ai_error" ? outcome.detail : null;
  await saveGradedSubmission(sql, {
    studentId,
    lessonId: lesson.id,
    answer,
    verdict,
    error,
    receivedAt: input.receivedAt,
  });
  if (verdict.status !== "revise") await setCurrentLesson(sql, studentId, null);

  const lessons = await listLessonsWithProgress(sql, studentId);
  return { verdict, done: lessons.filter((l) => l.progress === "done").length, total: lessons.length };
}
