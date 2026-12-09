import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_DIR, migrate } from "../../src/db/migrate.ts";
import { resetSchema, testDb } from "../helpers/db.ts";

const sql = testDb();

afterAll(() => sql.end());

async function tableExists(name: string): Promise<boolean> {
  const [row] = await sql`select to_regclass(${`public.${name}`}) is not null as exists`;
  return row?.exists === true;
}

describe("migrate", () => {
  beforeAll(() => resetSchema(sql));

  it("applies every migration file of an empty database, in name order", async () => {
    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
    expect(await migrate(sql)).toEqual(files);
    expect(await tableExists("students")).toBe(true);
    expect(await tableExists("llm_calls")).toBe(true);
  });

  it("applies nothing the second time", async () => {
    expect(await migrate(sql)).toEqual([]);
  });

  it("rolls back a failing migration whole and keeps the ones before it", async () => {
    await resetSchema(sql);
    const dir = await mkdtemp(join(tmpdir(), "migrations-"));
    await writeFile(join(dir, "001_ok.sql"), "create table ok_table (id int);");
    await writeFile(join(dir, "002_bad.sql"), "create table half_done (id int);\nselect 1 / 0;");

    await expect(migrate(sql, dir)).rejects.toThrow(/division by zero/);

    expect(await tableExists("ok_table")).toBe(true);
    expect(await tableExists("half_done")).toBe(false);
    const applied = await sql`select name from schema_migrations order by name`;
    expect(applied.map((r) => r.name)).toEqual(["001_ok.sql"]);
  });
});
