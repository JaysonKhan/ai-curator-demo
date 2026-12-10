import type { InlineKeyboard } from "grammy";
import { pino } from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { escalateQuestion } from "../../src/assistant/tools.ts";
import { openQueue } from "../../src/db/curator.ts";
import { upsertStudent } from "../../src/db/queries.ts";
import { seedLessons } from "../../src/db/seed.ts";
import { saveGradedSubmission } from "../../src/db/submissions.ts";
import type { Verdict } from "../../src/grading/verdict.ts";
import { createWebApp } from "../../src/web/app.ts";
import { freshSchema, testDb, truncateAll } from "../helpers/db.ts";

const sql = testDb();
beforeAll(() => freshSchema(sql));
beforeEach(async () => {
  await truncateAll(sql);
  await seedLessons(sql);
});
afterAll(() => sql.end());

const TOKEN = "panel-token-0123456789abcdef";

function setup(options: { failSend?: boolean } = {}) {
  const sent: { tgId: number; text: string; keyboard?: InlineKeyboard }[] = [];
  const app = createWebApp({
    sql,
    logger: pino({ level: "silent" }),
    dashboardToken: TOKEN,
    minutesPerReview: 5,
    review: { token: "review-token-0123456789abcdef", file: "missing.md" },
    sendToStudent: async (tgId, text, keyboard) => {
      if (options.failSend) throw new Error("Telegram is down");
      sent.push({ tgId, text, ...(keyboard ? { keyboard } : {}) });
    },
  });
  const post = (path: string, form: Record<string, string> = {}) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
    });
  return { app, sent, post };
}

const verdict = (reason: Verdict["reason"]): Verdict => ({
  status: "escalated",
  reason,
  criteria: [{ id: "c", title: "Польза для семьи", required: true, met: false, quote: null, note: "Не названа." }],
  flags: reason === "sensitive" ? ["sensitive"] : [],
  feedback: "Отзыв модели.",
});

async function queued(reason: Verdict["reason"], text = "Мой ответ <b>жирный</b>") {
  const student = await upsertStudent(sql, { tgId: 11, name: "Анна" });
  const [l2] = await sql<{ id: number }[]>`select id from lessons where position = 2`;
  await saveGradedSubmission(sql, {
    studentId: student.id,
    lessonId: l2?.id ?? 0,
    answer: text,
    verdict: verdict(reason),
    error: null,
    receivedAt: new Date(Date.now() - 3000),
  });
  const [item] = await openQueue(sql);
  return item?.id ?? 0;
}

describe("panel", () => {
  it("is not found under any other token", async () => {
    const { app } = setup();
    expect((await app.request("/c/wrong-token")).status).toBe(404);
    expect((await app.request("/c/")).status).toBe(404);
  });

  it("keeps search engines out", async () => {
    const { app } = setup();
    const res = await app.request(`/c/${TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toContain("noindex");
    expect(await res.text()).toContain('<meta name="robots" content="noindex, nofollow"');
    expect(await (await app.request("/robots.txt")).text()).toContain("Disallow: /");
  });

  it("says under the title that every number comes from the bot's database, except the marked assumption", async () => {
    const { app } = setup();
    const page = await (await app.request(`/c/${TOKEN}`)).text();
    expect(page).toContain(
      "Демо для тестового задания. Все цифры считаются из базы бота, кроме отмеченного допущения.",
    );
  });

  it("shows the queue with the answer escaped, the AI's opinion and the metrics", async () => {
    await queued("stuck");
    const { app } = setup();
    const page = await (await app.request(`/c/${TOKEN}`)).text();
    expect(page).toContain("Очередь (1)");
    expect(page).toContain("Анна");
    expect(page).toContain("Мой ответ &lt;b&gt;жирный&lt;/b&gt;");
    expect(page).toContain("третья попытка без зачёта");
    expect(page).toContain("Польза для семьи");
    expect(page).toContain("Отзыв модели.");
    expect(page).toContain("Всего ответов");
    expect(page).toContain("допущение, заменить реальной цифрой");
    expect(page).toContain(`action="/c/${TOKEN}/queue/`);
  });

  it("on «Принять» closes the item and tells the student, with the comment", async () => {
    const id = await queued("stuck");
    const { post, sent } = setup();
    const res = await post(`/c/${TOKEN}/queue/${id}/accept`, { comment: "Отлично." });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/c/${TOKEN}?done=accept`);
    expect(await openQueue(sql)).toEqual([]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ tgId: 11, text: expect.stringContaining("зачтён куратором") });
    expect(sent[0]?.text).toContain("Отлично.");
  });

  it("on «Вернуть с комментарием» sends the comment and a button back to the lesson", async () => {
    const id = await queued("stuck");
    const { post, sent } = setup();
    await post(`/c/${TOKEN}/queue/${id}/return`, { comment: "Добавьте <пользу> для семьи." });
    expect(sent[0]?.text).toContain("возвращён на доработку");
    expect(sent[0]?.text).toContain("Добавьте &lt;пользу&gt; для семьи.");
    const buttons = sent[0]?.keyboard?.inline_keyboard.flat().map((b) => ("callback_data" in b ? b.callback_data : ""));
    expect(buttons?.[0]).toMatch(/^lesson:\d+$/);
  });

  it("refuses a return without a comment and changes nothing", async () => {
    const id = await queued("stuck");
    const { post, sent } = setup();
    const res = await post(`/c/${TOKEN}/queue/${id}/return`, { comment: " " });
    expect(res.headers.get("location")).toBe(`/c/${TOKEN}?error=comment_required`);
    expect(await openQueue(sql)).toHaveLength(1);
    expect(sent).toEqual([]);
  });

  it("only lets a curator reply to a hard message", async () => {
    const id = await queued("sensitive", "Сил нет");
    const { app, post, sent } = setup();
    const page = await (await app.request(`/c/${TOKEN}`)).text();
    expect(page).toContain(`/queue/${id}/reply`);
    expect(page).not.toContain(`/queue/${id}/accept`);

    expect((await post(`/c/${TOKEN}/queue/${id}/accept`)).headers.get("location")).toContain("error=not_allowed");
    await post(`/c/${TOKEN}/queue/${id}/reply`, { comment: "Я здесь, напишите, как вы." });
    expect(sent[0]?.text).toContain("Сообщение от куратора");
    expect(sent[0]?.text).toContain("Я здесь, напишите, как вы.");
  });

  it("shows a question the assistant handed over, and only lets a curator reply to it", async () => {
    const student = await upsertStudent(sql, { tgId: 11, name: "Анна" });
    const [msg] = await sql<{ id: number }[]>`
      insert into messages (student_id, role, text) values (${student.id}, 'user', 'Можно продлить <срок>?') returning id
    `;
    await escalateQuestion(sql, { studentId: student.id, messageId: msg?.id ?? 0, reason: "question" });
    const [item] = await openQueue(sql);
    const { app, post, sent } = setup();

    const page = await (await app.request(`/c/${TOKEN}`)).text();
    expect(page).toContain("вопрос вне урока");
    expect(page).toContain("Можно продлить &lt;срок&gt;?");
    expect(page).not.toContain(`/queue/${item?.id}/accept`);

    await post(`/c/${TOKEN}/queue/${item?.id}/reply`, { comment: "Да, до пятницы." });
    expect(sent).toMatchObject([{ tgId: 11, text: expect.stringContaining("Да, до пятницы.") }]);
    expect(await openQueue(sql)).toEqual([]);
  });

  it("says so when the student could not be told, the decision itself kept", async () => {
    const id = await queued("stuck");
    const { post } = setup({ failSend: true });
    const res = await post(`/c/${TOKEN}/queue/${id}/accept`);
    expect(res.headers.get("location")).toBe(`/c/${TOKEN}?error=send_failed`);
    expect(await openQueue(sql)).toEqual([]);
  });

  it("rejects actions under a wrong token", async () => {
    const id = await queued("stuck");
    const { post } = setup();
    expect((await post(`/c/wrong-token/queue/${id}/accept`)).status).toBe(404);
    expect(await openQueue(sql)).toHaveLength(1);
  });
});

describe("panel: five days of silence (demo)", () => {
  async function silentCandidate(name = "Вера <i>") {
    return upsertStudent(sql, { tgId: 21, name });
  }

  it("offers every student in a list, most recently active first", async () => {
    const vera = await silentCandidate();
    await upsertStudent(sql, { tgId: 22, name: "Борис" });
    await sql`update students set last_active_at = now() - interval '1 day' where id = ${vera.id}`;
    const { app } = setup();

    const page = await (await app.request(`/c/${TOKEN}`)).text();
    expect(page).toContain(`action="/c/${TOKEN}/silence"`);
    expect(page).toContain("Имитировать 5 дней тишины");
    expect(page).toContain("Вера &lt;i&gt;");
    expect(page.indexOf("Борис")).toBeLessThan(page.indexOf("Вера &lt;i&gt;"));
  });

  it("moves the student's activity back and sends the nudge at once", async () => {
    const vera = await silentCandidate();
    const { post, sent } = setup();

    const res = await post(`/c/${TOKEN}/silence`, { studentId: String(vera.id) });

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/c/${TOKEN}?done=nudge_sent#nudges`);
    expect(sent).toMatchObject([{ tgId: 21, text: expect.stringContaining("Маленький шаг на сегодня") }]);
    expect(await sql`select count(*)::int as n from nudges`).toEqual([{ n: 1 }]);
    const page = await (await setup().app.request(`/c/${TOKEN}?done=nudge_sent`)).text();
    expect(page.indexOf("Напоминание отправлено")).toBeGreaterThan(page.indexOf('id="nudges"'));
  });

  it("says when no nudge is due, when it did not arrive, and when there is no such student", async () => {
    const vera = await silentCandidate();
    await sql`insert into nudges (student_id, lesson_id) select ${vera.id}, id from lessons where position = 1`;
    await sql`insert into nudges (student_id, lesson_id) select ${vera.id}, id from lessons where position = 1`;
    await sql`insert into nudges (student_id, lesson_id) select ${vera.id}, id from lessons where position = 1`;
    expect((await setup().post(`/c/${TOKEN}/silence`, { studentId: String(vera.id) })).headers.get("location")).toBe(
      `/c/${TOKEN}?error=nudge_none#nudges`,
    );

    const boris = await upsertStudent(sql, { tgId: 22, name: "Борис" });
    const failing = setup({ failSend: true });
    expect((await failing.post(`/c/${TOKEN}/silence`, { studentId: String(boris.id) })).headers.get("location")).toBe(
      `/c/${TOKEN}?error=nudge_failed#nudges`,
    );

    expect((await setup().post(`/c/${TOKEN}/silence`, { studentId: "9999" })).headers.get("location")).toBe(
      `/c/${TOKEN}?error=no_student#nudges`,
    );
  });

  it("rejects the button under a wrong token", async () => {
    const vera = await silentCandidate();
    const { post, sent } = setup();
    expect((await post(`/c/wrong-token/silence`, { studentId: String(vera.id) })).status).toBe(404);
    expect(sent).toEqual([]);
  });
});
