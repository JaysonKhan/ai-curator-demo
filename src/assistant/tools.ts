import type { Sql } from "postgres";
import { listLessonsWithProgress, type Progress } from "../db/queries.ts";
import type { Rubric } from "../grading/rubric.ts";

// What the assistant's tools do, against the bot's own tables (PLAN 7.2). Search is Postgres full-text search in
// Russian: three lessons need no vector database.

export interface LessonHit {
  position: number;
  title: string;
  /** The lesson as the model reads it: material, assignment and criteria. */
  text: string;
}

/** The longest lesson text handed to the model; ours are well under it. */
const MAX_LESSON_CHARS = 4000;

/**
 * Lessons matching any word of the query, best first, at most two. Every word counts on its own: a question rarely
 * shares all its words with the material.
 */
export async function searchLessons(sql: Sql, query: string): Promise<LessonHit[]> {
  const words = query.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.length === 0) return [];
  const rows = await sql<{ position: number; title: string; content_md: string; assignment: string; rubric: Rubric }[]>`
    select l.position, l.title, l.content_md, l.assignment, l.rubric
    from lessons l,
      to_tsvector('russian', l.title || ' ' || l.content_md || ' ' || l.assignment) as doc,
      websearch_to_tsquery('russian', ${words.join(" or ")}) as q
    where doc @@ q
    order by ts_rank(doc, q) desc, l.position
    limit 2
  `;
  return rows.map((l) => ({
    position: l.position,
    title: l.title,
    text: [
      `Урок ${l.position}. ${l.title}`,
      `Материал:\n${l.content_md}`,
      `Задание:\n${l.assignment}`,
      `Критерии проверки: ${l.rubric.map((c) => c.title).join("; ")}.`,
    ]
      .join("\n\n")
      .slice(0, MAX_LESSON_CHARS),
  }));
}

const PROGRESS: Record<Progress, string> = {
  new: "не начат",
  in_progress: "в работе",
  review: "ответ у куратора",
  done: "пройден",
};

export async function progressText(sql: Sql, studentId: number): Promise<string> {
  const lessons = await listLessonsWithProgress(sql, studentId);
  const done = lessons.filter((l) => l.progress === "done").length;
  return [
    ...lessons.map((l) => `${l.position}. ${l.title}: ${PROGRESS[l.progress]}`),
    `Пройдено ${done} из ${lessons.length}.`,
  ].join("\n");
}

export type EscalationReason = "question" | "sensitive";

/**
 * Puts the student's message in the curator queue, once: calling again only raises a plain question to `sensitive`,
 * never lowers it.
 */
export async function escalateQuestion(
  sql: Sql,
  input: { studentId: number; messageId: number; reason: EscalationReason },
): Promise<void> {
  await sql.begin(async (tx) => {
    const [existing] = await tx<{ id: number; reason: string }[]>`
      select id, reason from curator_queue where kind = 'question' and ref_id = ${input.messageId} for update
    `;
    if (!existing) {
      await tx`
        insert into curator_queue (student_id, kind, ref_id, reason)
        values (${input.studentId}, 'question', ${input.messageId}, ${input.reason})
      `;
    } else if (input.reason === "sensitive" && existing.reason !== "sensitive") {
      await tx`update curator_queue set reason = 'sensitive' where id = ${existing.id}`;
    }
  });
}
