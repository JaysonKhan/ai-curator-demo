import type { Sql } from "postgres";
import { loadDbConfig } from "../config.ts";
import { createDb } from "./client.ts";

// For testing by hand: answers lock lessons (done, or waiting for a curator) and until the panel (stage 5) nothing
// releases them. This wipes one student's history, and only in a local database.

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function assertLocalDatabase(url: string): void {
  // The host only: the URL holds the password.
  if (!LOCAL_HOSTS.has(new URL(url).hostname)) throw new Error("reset-student works on a local database only");
}

/** Deletes the student's answers, queue entries, messages and nudges and closes their open lesson; keeps the student. */
export async function resetStudent(sql: Sql, tgId: number) {
  return sql.begin(async (tx) => {
    const [student] = await tx<{ id: number }[]>`select id from students where tg_id = ${tgId}`;
    if (!student) throw new Error(`no student with Telegram id ${tgId}`);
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
  // The owner tests with their own Telegram account, so it is the default.
  const tgId = Number(process.argv[2] ?? process.env.ADMIN_TG_ID);
  if (!Number.isInteger(tgId) || tgId <= 0) {
    throw new Error("usage: npm run reset-student -- <telegram id>; without one, ADMIN_TG_ID from .env");
  }
  const sql = createDb(DATABASE_URL);
  try {
    const removed = await resetStudent(sql, tgId);
    console.log(
      `removed ${removed.submissions} answers, ${removed.queue} queue entries, ${removed.messages} messages, ` +
        `${removed.nudges} nudges; no lesson open`,
    );
  } finally {
    await sql.end();
  }
}
