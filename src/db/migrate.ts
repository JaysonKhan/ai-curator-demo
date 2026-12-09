import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Sql } from "postgres";
import { loadDbConfig } from "../config.ts";
import { createDb } from "./client.ts";

export const MIGRATIONS_DIR = join(import.meta.dirname, "../../migrations");

/**
 * Applies the `*.sql` files of `dir` not yet listed in `schema_migrations`, in name order, each in its own transaction
 * together with its bookkeeping row: a failing file leaves no trace. Returns the names applied.
 */
export async function migrate(sql: Sql, dir = MIGRATIONS_DIR): Promise<string[]> {
  await sql`
    create table if not exists schema_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    )
  `;
  const done = new Set((await sql<{ name: string }[]>`select name from schema_migrations`).map((r) => r.name));
  const pending = (await readdir(dir)).filter((f) => f.endsWith(".sql") && !done.has(f)).sort();
  for (const name of pending) {
    const text = await readFile(join(dir, name), "utf8");
    await sql.begin(async (tx) => {
      await tx.unsafe(text);
      await tx`insert into schema_migrations (name) values (${name})`;
    });
  }
  return pending;
}

if (import.meta.main) {
  const sql = createDb(loadDbConfig().DATABASE_URL);
  try {
    const applied = await migrate(sql);
    console.log(applied.length > 0 ? `applied: ${applied.join(", ")}` : "up to date");
  } finally {
    await sql.end();
  }
}
