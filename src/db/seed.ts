import type { Sql } from "postgres";
import { z } from "zod";
import { lessons as demoLessons } from "../../content/index.ts";
import { loadDbConfig } from "../config.ts";
import { rubricSchema } from "../grading/rubric.ts";
import { createDb } from "./client.ts";

export const lessonSchema = z.object({
  position: z.number().int().positive(),
  title: z.string().trim().min(1),
  /** Lesson material, light Markdown: **bold**, numbered and `-` lists. */
  content_md: z.string().trim().min(1),
  assignment: z.string().trim().min(1),
  rubric: rubricSchema,
});

export type LessonSeed = z.input<typeof lessonSchema>;

/** Upserts lessons by position, all in one transaction, after validating every one of them. */
export async function seedLessons(sql: Sql, lessons: readonly LessonSeed[] = demoLessons): Promise<void> {
  const valid = lessons.map((lesson) => lessonSchema.parse(lesson));
  await sql.begin(async (tx) => {
    for (const l of valid) {
      await tx`
        insert into lessons (position, title, content_md, assignment, rubric)
        values (${l.position}, ${l.title}, ${l.content_md}, ${l.assignment}, ${tx.json(l.rubric)})
        on conflict (position) do update set
          title = excluded.title,
          content_md = excluded.content_md,
          assignment = excluded.assignment,
          rubric = excluded.rubric
      `;
    }
  });
}

if (import.meta.main) {
  const sql = createDb(loadDbConfig().DATABASE_URL);
  try {
    await seedLessons(sql);
    console.log(`seeded ${demoLessons.length} lessons`);
  } finally {
    await sql.end();
  }
}
