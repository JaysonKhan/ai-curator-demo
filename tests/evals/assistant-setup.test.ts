import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prepareStudent } from "../../evals/assistant.ts";
import { progressText } from "../../src/assistant/tools.ts";
import { upsertStudent } from "../../src/db/queries.ts";
import { seedLessons } from "../../src/db/seed.ts";
import { freshSchema, testDb, truncateAll } from "../helpers/db.ts";

const sql = testDb();
beforeAll(() => freshSchema(sql));
beforeEach(async () => {
  await truncateAll(sql);
  await seedLessons(sql);
});
afterAll(() => sql.end());

describe("prepareStudent", () => {
  it("puts the case's lessons at the curator, as after a third return", async () => {
    const student = await upsertStudent(sql, { tgId: 1, name: "Студент" });
    await prepareStudent(sql, student.id, { inReview: [2] });
    const progress = await progressText(sql, student.id);
    expect(progress).toContain("2. Первое сообщение клиенту: ответ у куратора");
    expect(progress).toContain("1. Первый разбор отчёта: не начат");
  });

  it("leaves a new student as is without a setup", async () => {
    const student = await upsertStudent(sql, { tgId: 2, name: "Студент" });
    await prepareStudent(sql, student.id, undefined);
    expect(await progressText(sql, student.id)).not.toContain("ответ у куратора");
  });
});
