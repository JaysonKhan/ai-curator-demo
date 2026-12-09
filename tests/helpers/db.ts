import type { Sql } from "postgres";
import { createDb } from "../../src/db/client.ts";
import { migrate } from "../../src/db/migrate.ts";

/** Local WSL Postgres trusts 127.0.0.1; CI sets its own URL. The suite wipes this database. */
const url = process.env.TEST_DATABASE_URL ?? "postgres://ai_curator@127.0.0.1:5432/ai_curator_test";

export function testDb(): Sql {
  return createDb(url);
}

export async function resetSchema(sql: Sql): Promise<void> {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
}

/** Empty schema with every migration applied: call once per test file. */
export async function freshSchema(sql: Sql): Promise<void> {
  await resetSchema(sql);
  await migrate(sql);
}

export async function truncateAll(sql: Sql): Promise<void> {
  await sql.unsafe(`
    truncate students, lessons, submissions, curator_queue, messages, nudges, llm_calls restart identity cascade
  `);
}
