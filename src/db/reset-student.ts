import type { Sql } from "postgres";
import { loadDbConfig } from "../config.ts";
import { createDb } from "./client.ts";

// For testing by hand: answers lock lessons (done, or waiting for a curator) and until the panel (stage 5) nothing
// releases them. This wipes one student's history, and only in a local database. Students are named by the row id
// the bot's logs show as `studentId`.

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function assertLocalDatabase(url: string): void {
  // The host only: the URL holds the password.
  if (!LOCAL_HOSTS.has(new URL(url).hostname)) throw new Error("reset-student works on a local database only");
}

export async function listStudents(sql: Sql) {
  return sql<{ id: number; name: string; answers: number; last_active_at: Date }[]>`
    select s.id, s.name, count(sub.id)::int as answers, s.last_active_at
    from students s left join submissions sub on sub.student_id = s.id
    group by s.id
    order by s.id
  `;
}

/** Deletes the student's answers, queue entries, messages and nudges and closes their open lesson; keeps the student. */
export async function resetStudent(sql: Sql, studentId: number) {
  return sql.begin(async (tx) => {
    const [student] = await tx<{ id: number }[]>`select id from students where id = ${studentId}`;
    if (!student) throw new Error(`no student with id ${studentId}`);
    const queue = await tx`delete from curator_queue where student_id = ${student.id}`;
    const submissions = await tx`delete from submissions where student_id = ${student.id}`;
    const messages = await tx`delete from messages where student_id = ${student.id}`;
    const nudges = await tx`delete from nudges where student_id = ${student.id}`;
    await tx`update students set current_lesson_id = null where id = ${student.id}`;
    return { submissions: submissions.count, queue: queue.count, messages: messages.count, nudges: nudges.count };
  });
}

if (import.meta.main) {
  const { DATABASE_URL } = loadDbConfig();
  assertLocalDatabase(DATABASE_URL);
  const sql = createDb(DATABASE_URL);
  try {
    const arg = process.argv[2];
    if (arg === undefined) {
      console.log("Students (id is studentId in the bot's logs):");
      for (const s of await listStudents(sql)) {
        console.log(`  ${s.id}  ${s.name}  answers: ${s.answers}  last active: ${s.last_active_at.toISOString()}`);
      }
      console.log("Reset one: npm run reset-student -- 15");
    } else {
      const studentId = Number(arg);
      if (!Number.isInteger(studentId) || studentId <= 0) throw new Error("the student id must be a positive integer");
      const removed = await resetStudent(sql, studentId);
      console.log(
        `student ${studentId}: removed ${removed.submissions} answers, ${removed.queue} queue entries, ` +
          `${removed.messages} messages, ${removed.nudges} nudges; no lesson open`,
      );
    }
  } finally {
    await sql.end();
  }
}
