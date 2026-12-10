import type { InlineKeyboard } from "grammy";
import { pino } from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { upsertStudent } from "../../src/db/queries.ts";
import { seedLessons } from "../../src/db/seed.ts";
import { saveGradedSubmission } from "../../src/db/submissions.ts";
import type { Verdict } from "../../src/grading/verdict.ts";
import { nudgeRound, sendNudges, simulateSilence, startNudgeTimer } from "../../src/nudges/send.ts";
import { freshSchema, testDb, truncateAll } from "../helpers/db.ts";

const sql = testDb();
beforeAll(() => freshSchema(sql));
beforeEach(async () => {
  await truncateAll(sql);
  await seedLessons(sql);
});
afterAll(() => sql.end());

const noon = new Date("2026-12-14T07:00:00Z"); // 12:00 in Tashkent
const night = new Date("2026-12-14T19:00:00Z"); // 00:00 in Tashkent

function deps(options: { fail?: boolean } = {}) {
  const sent: { tgId: number; text: string; keyboard: InlineKeyboard }[] = [];
  const logs: Record<string, unknown>[] = [];
  return {
    sent,
    logs,
    deps: {
      sql,
      logger: pino({ level: "info" }, { write: (line: string) => void logs.push(JSON.parse(line)) }),
      send: async (tgId: number, text: string, keyboard: InlineKeyboard) => {
        if (options.fail) throw new Error("Forbidden: bot was blocked by the user");
        sent.push({ tgId, text, keyboard });
      },
    },
  };
}

async function student(tgId: number, silentDays: number) {
  const s = await upsertStudent(sql, { tgId, name: `Студент ${tgId}` });
  await sql`update students set last_active_at = ${new Date(noon.getTime() - silentDays * 86_400_000)} where id = ${s.id}`;
  return s;
}

const lessonId = async (position: number) =>
  (await sql<{ id: number }[]>`select id from lessons where position = ${position}`)[0]?.id ?? 0;

const accepted: Verdict = { status: "accepted", reason: null, criteria: [], flags: [], feedback: "Хорошо." };

describe("sendNudges", () => {
  it("nudges the students silent for three days and records each nudge", async () => {
    const silent = await student(1, 4);
    await student(2, 1);
    const { deps: d, sent } = deps();

    const results = await sendNudges(d, noon);

    expect(results).toEqual([{ studentId: silent.id, lessonId: await lessonId(1), delivered: true }]);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.tgId).toBe(1);
    expect(sent[0]?.text).toContain("Урок 1");
    const rows = await sql`select student_id, lesson_id, sent_at from nudges`;
    expect(rows).toEqual([{ student_id: silent.id, lesson_id: await lessonId(1), sent_at: noon }]);
  });

  it("moves on to the next lesson once one is passed, and sends nothing twice in a row", async () => {
    const s = await student(1, 5);
    await saveGradedSubmission(sql, {
      studentId: s.id,
      lessonId: await lessonId(1),
      answer: "Ответ",
      verdict: accepted,
      error: null,
      receivedAt: new Date(noon.getTime() - 5 * 86_400_000),
    });
    const { deps: d, sent } = deps();

    expect(await sendNudges(d, noon)).toMatchObject([{ lessonId: await lessonId(2) }]);
    expect(await sendNudges(d, noon)).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  it("keeps the nudge counted when Telegram refuses it, so a blocked bot is not retried every hour", async () => {
    await student(1, 4);
    const { deps: d, logs } = deps({ fail: true });

    expect(await sendNudges(d, noon)).toMatchObject([{ delivered: false }]);
    expect(await sql`select count(*)::int as n from nudges`).toEqual([{ n: 1 }]);
    expect(logs.some((l) => l.msg === "nudge not delivered")).toBe(true);
  });
});

describe("nudgeRound", () => {
  it("sends nothing at night", async () => {
    await student(1, 4);
    const { deps: d, sent } = deps();
    expect(await nudgeRound(d, night)).toEqual([]);
    expect(sent).toEqual([]);
    expect(await nudgeRound(d, noon)).toHaveLength(1);
  });
});

describe("simulateSilence", () => {
  it("moves one student's activity and nudges five days back", async () => {
    const s = await student(1, 0);
    const other = await student(2, 0);
    await sql`insert into nudges (student_id, lesson_id, sent_at) values (${s.id}, ${await lessonId(1)}, ${noon})`;

    expect(await simulateSilence(sql, s.id, 5)).toBe(true);

    const [moved] = await sql<{ last_active_at: Date }[]>`select last_active_at from students where id = ${s.id}`;
    expect(moved?.last_active_at).toEqual(new Date(noon.getTime() - 5 * 86_400_000));
    expect(await sql`select sent_at from nudges`).toEqual([{ sent_at: new Date(noon.getTime() - 5 * 86_400_000) }]);
    const [kept] = await sql<{ last_active_at: Date }[]>`select last_active_at from students where id = ${other.id}`;
    expect(kept?.last_active_at).toEqual(noon);
    expect(await simulateSilence(sql, 9999, 5)).toBe(false);
  });

  it("then lets one student, and only that one, be nudged right away", async () => {
    const s = await student(1, 0);
    await student(2, 10);
    await simulateSilence(sql, s.id, 5);
    const { deps: d, sent } = deps();

    expect(await sendNudges(d, noon, { studentId: s.id })).toMatchObject([{ studentId: s.id }]);
    expect(sent.map((m) => m.tgId)).toEqual([1]);
  });
});

describe("startNudgeTimer", () => {
  it("runs a round on every tick until stopped", async () => {
    await student(1, 4);
    const { deps: d, sent } = deps();
    const stop = startNudgeTimer(d, 20, () => noon);
    try {
      await vi.waitFor(() => expect(sent).toHaveLength(1), { timeout: 2000 });
    } finally {
      stop();
    }
    expect(await sql`select count(*)::int as n from nudges`).toEqual([{ n: 1 }]);
  });
});
