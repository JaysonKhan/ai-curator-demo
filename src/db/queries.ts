import type { Sql } from "postgres";
import type { Rubric } from "../grading/rubric.ts";

export interface Student {
  id: number;
  tg_id: number;
  name: string;
  created_at: Date;
  last_active_at: Date;
  /** The lesson whose assignment the student opened last: their next text message answers it. */
  current_lesson_id: number | null;
}

export interface Lesson {
  id: number;
  position: number;
  title: string;
  content_md: string;
  assignment: string;
  rubric: Rubric;
}

/** `review`: the latest attempt waits for a curator. */
export type Progress = "new" | "in_progress" | "review" | "done";

export interface LessonProgress {
  id: number;
  position: number;
  title: string;
  progress: Progress;
}

/**
 * Every update from a student goes through here, so `last_active_at` is the last time they wrote anything.
 * `created` is true on first contact (`xmax = 0` holds only for a freshly inserted row).
 */
export async function upsertStudent(
  sql: Sql,
  student: { tgId: number; name: string },
): Promise<Student & { created: boolean }> {
  const [row] = await sql<(Student & { created: boolean })[]>`
    insert into students (tg_id, name)
    values (${student.tgId}, ${student.name})
    on conflict (tg_id) do update set name = excluded.name, last_active_at = now()
    returning *, (xmax = 0) as created
  `;
  if (!row) throw new Error("upsert returned no row");
  return row;
}

export async function listLessonsWithProgress(sql: Sql, studentId: number): Promise<LessonProgress[]> {
  return sql<LessonProgress[]>`
    select
      l.id,
      l.position,
      l.title,
      case
        when bool_or(s.status in ('accepted', 'curator_accepted')) then 'done'
        when (array_agg(s.status order by s.attempt desc))[1] = 'escalated' then 'review'
        when count(s.id) > 0 then 'in_progress'
        else 'new'
      end as progress
    from lessons l
    left join submissions s on s.lesson_id = l.id and s.student_id = ${studentId}
    group by l.id
    order by l.position
  `;
}

export async function getLesson(sql: Sql, id: number): Promise<Lesson | undefined> {
  const [row] = await sql<Lesson[]>`
    select id, position, title, content_md, assignment, rubric from lessons where id = ${id}
  `;
  return row;
}

export async function setCurrentLesson(sql: Sql, studentId: number, lessonId: number | null): Promise<void> {
  await sql`update students set current_lesson_id = ${lessonId} where id = ${studentId}`;
}
