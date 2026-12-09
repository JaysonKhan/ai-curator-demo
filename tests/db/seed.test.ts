import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { lessons } from "../../content/index.ts";
import { seedLessons } from "../../src/db/seed.ts";
import { freshSchema, testDb, truncateAll } from "../helpers/db.ts";

const sql = testDb();

beforeAll(() => freshSchema(sql));
beforeEach(() => truncateAll(sql));
afterAll(() => sql.end());

describe("seedLessons", () => {
  it("writes one row per lesson, however many times it runs", async () => {
    await seedLessons(sql);
    await seedLessons(sql);
    const rows = await sql`select position, title from lessons order by position`;
    expect(rows.map((r) => r.position)).toEqual(lessons.map((l) => l.position));
  });

  it("updates a lesson in place when its content changes, keeping its id", async () => {
    await seedLessons(sql);
    const [before] = await sql`select id from lessons where position = 1`;
    const first = lessons[0];
    if (!first) throw new Error("no demo lessons");
    await seedLessons(sql, [{ ...first, title: "Новое название" }]);
    const [after] = await sql`select id, title from lessons where position = 1`;
    expect(after?.id).toBe(before?.id);
    expect(after?.title).toBe("Новое название");
  });

  it("validates everything before writing anything", async () => {
    const first = lessons[0];
    if (!first) throw new Error("no demo lessons");
    await expect(seedLessons(sql, [first, { ...first, position: 2, rubric: [] }])).rejects.toThrow();
    const [row] = await sql`select count(*) as n from lessons`;
    expect(row?.n).toBe(0);
  });
});
