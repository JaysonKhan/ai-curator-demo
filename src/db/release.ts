import { loadDbConfig } from "../config.ts";
import { createDb } from "./client.ts";
import { migrate } from "./migrate.ts";
import { seedLessons } from "./seed.ts";

/** Migrations, then the demo lessons; both are safe to run again. */
export async function release(sql: Parameters<typeof migrate>[0]): Promise<void> {
  await migrate(sql);
  await seedLessons(sql);
}

// Fly's release_command (fly.toml): one command, no shell, run on every deploy before the new machine starts.
if (import.meta.main) {
  const sql = createDb(loadDbConfig().DATABASE_URL);
  try {
    await release(sql);
    console.log("release: database migrated and seeded");
  } finally {
    await sql.end();
  }
}
