import type { BotFullInfo, Update } from "grammy/types";
import { pino } from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createBot } from "../../src/bot/bot.ts";
import { ASSISTANT, CURATOR_REPLY, INTRO, REFUSAL, SENSITIVE_FALLBACK, SERVICE } from "../../src/bot/texts.ts";
import { seedLessons } from "../../src/db/seed.ts";
import type { LlmGrade } from "../../src/grading/verdict.ts";
import type { Llm } from "../../src/llm/llm.ts";
import { recordLlmCall } from "../../src/llm/record.ts";
import { freshSchema, testDb, truncateAll } from "../helpers/db.ts";
import { fakeAgent, fakeLlm, type ScriptedStep } from "../helpers/llm.ts";

const sql = testDb();
beforeAll(() => freshSchema(sql));
beforeEach(async () => {
  await truncateAll(sql);
  await seedLessons(sql);
});
afterAll(() => sql.end());

const ADMIN_ID = 999;
const CHAT_ID = 100;
const from = { id: CHAT_ID, is_bot: false, first_name: "Анна" };
const chat = { id: CHAT_ID, type: "private" as const, first_name: "Анна" };

const answer =
  "Моя аудитория: родители подростков 14-17 лет, которые выбирают профиль. Во вторник напишу пяти знакомым, " +
  "в среду опубликую пост, в пятницу проведу разбор. Цель: до 20 декабря три платных разбора.";

/** Lesson 3's criteria, all met or all not. */
function grade3(met: boolean): LlmGrade {
  const ids = ["clear_audience", "three_actions", "measurable_goal", "why_niche"];
  const quote = met ? "Моя аудитория: родители подростков" : null;
  return { criteria: ids.map((id) => ({ id, met, quote, note: "" })), feedback: "Отзыв модели.", flags: [] };
}

interface Sent {
  method: string;
  payload: Record<string, unknown>;
}

/** A real bot whose Telegram API calls are kept in `sent` instead of leaving the machine. */
function setup(
  replies: unknown[] = [],
  options: {
    dailyBudgetUsd?: number;
    failChat?: boolean;
    holdModel?: Promise<void>;
    /** The assistant's replies, for messages sent with no lesson open. */
    steps?: (ScriptedStep | Error)[];
  } = {},
) {
  const { llm: inner } = fakeLlm(replies);
  const { agent } = fakeAgent(options.steps ?? []);
  const llm: Llm = {
    async structured(request) {
      await options.holdModel; // a model call still running, for as long as the test holds it
      return inner.structured(request);
    },
  };
  const logs: Record<string, unknown>[] = [];
  const logger = pino({ level: "info" }, { write: (line: string) => void logs.push(JSON.parse(line)) });
  const app = createBot({
    token: "123:test",
    sql,
    llm,
    agent,
    adminId: ADMIN_ID,
    dailyBudgetUsd: options.dailyBudgetUsd ?? 2,
    logger,
    botInfo: { id: 1, is_bot: true, first_name: "Куратор", username: "curator_test_bot" } as unknown as BotFullInfo,
  });
  const sent: Sent[] = [];
  let failChat = options.failChat ?? false;
  app.bot.api.config.use(async (_prev, method, payload) => {
    const p = payload as Record<string, unknown>;
    if (failChat && p.chat_id === CHAT_ID) {
      failChat = false;
      throw new Error("Telegram is down");
    }
    sent.push({ method, payload: p });
    return { ok: true, result: true } as never;
  });

  let id = 0;
  const send = (update: Omit<Update, "update_id">) => app.bot.handleUpdate({ update_id: ++id, ...update } as Update);
  const text = (t: string) =>
    send({
      message: {
        message_id: ++id,
        date: Math.floor(Date.now() / 1000),
        chat,
        from,
        text: t,
        ...(t.startsWith("/")
          ? { entities: [{ type: "bot_command" as const, offset: 0, length: t.split(" ")[0]?.length ?? 0 }] }
          : {}),
      },
    });
  const press = (data: string) =>
    send({
      callback_query: {
        id: String(++id),
        from,
        chat_instance: "c",
        data,
        message: { message_id: 1, date: 0, chat, text: "" },
      },
    } as Omit<Update, "update_id">);
  const toChat = () => sent.filter((s) => s.method === "sendMessage" && s.payload.chat_id === CHAT_ID);
  const toAdmin = () => sent.filter((s) => s.method === "sendMessage" && s.payload.chat_id === ADMIN_ID);
  const lastText = () => String(toChat().at(-1)?.payload.text);
  return { app, sent, logs, text, press, toChat, toAdmin, lastText };
}

async function lessonId(position: number): Promise<number> {
  const [row] = await sql`select id from lessons where position = ${position}`;
  return row?.id;
}

describe("bot", () => {
  it("greets on /start with the lessons and tells the owner about a new student once", async () => {
    const t = setup();
    await t.text("/start");
    const greeting = t.toChat()[0]?.payload;
    expect(String(greeting?.text)).toContain(INTRO);
    expect(String(greeting?.text)).toContain("пройдено 0 из 3");
    expect(greeting?.reply_markup).toMatchObject({ inline_keyboard: [[{}], [{}], [{}]] });
    expect(t.toAdmin().map((s) => s.payload.text)).toEqual(["Новый пользователь: Анна (id 100)."]);

    await t.text("/start");
    expect(t.toAdmin()).toHaveLength(1);
  });

  it("opens a lesson in HTML and takes the next message as its answer", async () => {
    const t = setup();
    const id = await lessonId(3);
    await t.press(`lesson:${id}`);
    expect(t.sent.some((s) => s.method === "answerCallbackQuery")).toBe(true);
    expect(t.toChat().at(-1)?.payload).toMatchObject({ parse_mode: "HTML" });
    expect(t.lastText()).toContain("Урок 3.");
    const [student] = await sql`select current_lesson_id from students`;
    expect(student?.current_lesson_id).toBe(id);
  });

  it("acknowledges an answer at once and sends the verdict when grading is done", async () => {
    const t = setup([grade3(true)]);
    await t.press(`lesson:${await lessonId(3)}`);
    await t.text(answer);
    expect(t.lastText()).toBe(SERVICE.checking);

    await t.app.drain();
    expect(t.lastText()).toContain("Зачтено");
    expect(t.lastText()).toContain("Пройдено 1 из 3.");
    expect(await sql`select status from submissions`).toEqual([{ status: "accepted" }]);
  });

  it("does not grade a second answer while the first is still being graded", async () => {
    const model = Promise.withResolvers<void>();
    const t = setup([grade3(false), grade3(false)], { holdModel: model.promise });
    await t.press(`lesson:${await lessonId(3)}`);
    await t.text(answer);
    await t.text(answer);
    expect(t.lastText()).toBe(REFUSAL.busy);
    model.resolve();
    await t.app.drain();
    expect(await sql`select id from submissions`).toHaveLength(1);
  });

  it("passes a message sent with no lesson open to the assistant", async () => {
    const t = setup([], { steps: [{ text: "До 600 знаков." }] });
    await t.text("Какой длины первое сообщение?");
    expect(t.sent.some((s) => s.method === "sendChatAction")).toBe(true);
    await t.app.drain();
    expect(t.lastText()).toBe("До 600 знаков.");
    expect(t.toChat().at(-1)?.payload.reply_markup).toBeDefined();
    expect(await sql`select id from submissions`).toEqual([]);
  });

  it("treats a message as a question once the student goes back to the lesson list", async () => {
    const t = setup([], { steps: [{ text: "Ответ ассистента." }] });
    await t.press(`lesson:${await lessonId(3)}`);
    await t.press("lessons");
    await t.text(answer);
    await t.app.drain();
    expect(t.lastText()).toBe("Ответ ассистента.");
    expect(await sql`select id from submissions`).toEqual([]);
  });

  it("hands a hard message outside a lesson to a curator, warns the owner and names no number", async () => {
    const hard = "Сил нет, хочу исчезнуть";
    const t = setup([], {
      steps: [
        { tools: [{ name: "escalate_to_curator", input: { reason: "sensitive" } }] },
        { text: "Слышу вас. Позвоните 112." },
      ],
    });
    await t.text(hard);
    await t.app.drain();
    expect(t.lastText()).toBe(SENSITIVE_FALLBACK);
    expect(await sql`select kind, reason from curator_queue`).toEqual([{ kind: "question", reason: "sensitive" }]);
    const alerts = t.toAdmin().map((s) => String(s.payload.text));
    expect(alerts).toContainEqual(expect.stringMatching(/^Срочно: тяжёлое сообщение\. Анна, вне урока/));
    expect(alerts.join("\n")).not.toContain(hard);
  });

  it("tells the student when the assistant fails, and the owner why", async () => {
    const t = setup([], { steps: [new Error("API down")] });
    await t.text("Вопрос");
    await t.app.drain();
    expect(t.lastText()).toBe(ASSISTANT.failed);
    expect(t.toAdmin().map((s) => String(s.payload.text))).toContainEqual(expect.stringContaining("API down"));
  });

  it("passes a returned answer to the curator queue on «Позвать куратора»", async () => {
    const t = setup([grade3(false)]);
    const id = await lessonId(3);
    await t.press(`lesson:${id}`);
    await t.text(answer);
    await t.app.drain();
    expect(t.lastText()).toContain("Нужно доработать");

    await t.press(`curator:${id}`);
    expect(t.lastText()).toBe(CURATOR_REPLY.escalated);
    expect(await sql`select reason from curator_queue`).toEqual([{ reason: "requested" }]);
    expect(t.toAdmin().map((s) => String(s.payload.text))).toContainEqual(expect.stringContaining("позвал куратора"));
  });

  it("tells the owner at once when a hard message lands in the queue, without its text", async () => {
    const hard = "Сил нет, хочу исчезнуть";
    const t = setup([{ criteria: [], feedback: "Спасибо, что написали.", flags: ["sensitive"] }]);
    await t.press(`lesson:${await lessonId(1)}`);
    await t.text(hard);
    await t.app.drain();

    const alerts = t.toAdmin().map((s) => String(s.payload.text));
    expect(alerts).toContainEqual(expect.stringMatching(/^Срочно: тяжёлое сообщение/));
    expect(alerts.join("\n")).not.toContain(hard);
  });

  it("over the daily budget refuses to grade and alerts the owner once a day", async () => {
    const t = setup([], { dailyBudgetUsd: 0.001 });
    const call = {
      purpose: "grade",
      model: "claude-haiku-5-5" as const,
      inputTokens: 2000,
      outputTokens: 800,
      latencyMs: 1,
    };
    await recordLlmCall(sql, call);
    await recordLlmCall(sql, call);
    await t.press(`lesson:${await lessonId(3)}`);
    await t.text(answer);
    await t.text(answer);

    expect(t.lastText()).toBe(REFUSAL.budget);
    expect(t.toAdmin().filter((s) => String(s.payload.text).includes("лимит"))).toHaveLength(1);
  });

  it("tells the owner when a handler fails", async () => {
    const t = setup([], { failChat: true });
    await t.text("/start");
    expect(t.toAdmin().map((s) => String(s.payload.text))).toContainEqual(expect.stringContaining("Telegram is down"));
  });

  it("logs what happened to each answer, without its text or the student's name", async () => {
    const t = setup([grade3(false)], { steps: [{ text: "Ответ." }] });
    const id = await lessonId(3);
    await t.text(answer);
    await t.app.drain();
    await t.press(`lesson:${id}`);
    await t.text(answer);
    await t.app.drain();
    await t.press(`curator:${id}`);

    const events = t.logs.filter((l) => l.msg !== undefined && l.studentId !== undefined);
    expect(events.map((l) => l.msg)).toEqual([
      "student joined",
      "question received",
      "question answered",
      "lesson opened",
      "answer received",
      "answer graded",
      "curator requested",
    ]);
    expect(events[1]).toMatchObject({ chars: answer.length });
    expect(events[2]).toMatchObject({ steps: 1, tools: [], escalation: null, ms: expect.any(Number) });
    expect(events[4]).toMatchObject({ lessonId: id, chars: answer.length });
    expect(events[5]).toMatchObject({ lessonId: id, status: "revise", reason: null, ms: expect.any(Number) });
    expect(events[6]).toMatchObject({ lessonId: id, result: "escalated" });
    const all = JSON.stringify(t.logs);
    expect(all).not.toContain("Моя аудитория");
    expect(all).not.toContain("Анна");
  });

  it("asks for text when a student sends something else, and knows only /start", async () => {
    const t = setup();
    await t.text("/help");
    expect(t.lastText()).toBe(SERVICE.unknownCommand);
    await t.app.bot.handleUpdate({
      update_id: 1000,
      message: { message_id: 1000, date: 0, chat, from, sticker: { file_id: "s" } },
    } as unknown as Update);
    expect(t.lastText()).toBe(SERVICE.textOnly);
  });
});
