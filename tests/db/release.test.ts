import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { release } from "../../src/db/release.ts";
import { resetSchema, testDb } from "../helpers/db.ts";

const sql = testDb();
beforeAll(() => resetSchema(sql));
afterAll(() => sql.end());

describe("release", () => {
  it("migrates and seeds an empty database, and changes nothing the second time", async () => {
    await release(sql);
    await release(sql);
    expect(await sql`select count(*)::int as n from lessons`).toEqual([{ n: 3 }]);
    expect((await sql`select name from schema_migrations`).length).toBeGreaterThan(0);
  });
});
