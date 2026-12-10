import { Bot, type Context } from "grammy";
import type { BotFullInfo } from "grammy/types";
import type { Logger } from "pino";
import type { Sql } from "postgres";
import { answerQuestion } from "../assistant/assistant.ts";
import { getLesson, listLessonsWithProgress, type Student, setCurrentLesson, upsertStudent } from "../db/queries.ts";
import { messagesInLastHour, requestCurator } from "../db/submissions.ts";
import type { AgentLlm, Llm } from "../llm/llm.ts";
import { spentTodayUsd } from "../llm/record.ts";
import { answerRefusal, gradeAnswer, questionRefusal } from "./answer.ts";
import {
  ADMIN,
  ASSISTANT,
  assistantMessage,
  backToLessons,
  CURATOR_REPLY,
  INTRO,
  lessonCard,
  lessonsMessage,
  REFUSAL,
  SERVICE,
  verdictMessage,
} from "./texts.ts";

type BotContext = Context & { student: Student };

export interface BotDeps {
  token: string;
  sql: Sql;
  /** The grader's model. */
  llm: Llm;
  /** The assistant's model, for messages sent with no lesson open. */
  agent: AgentLlm;
  /** Owner's Telegram id: new-student, queue, error and budget alerts. */
  adminId: number;
  dailyBudgetUsd: number;
  logger: Logger;
  /** Set in tests so the bot does not call getMe. */
  botInfo?: BotFullInfo;
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));
const tashkentDay = () => new Date().toLocaleDateString("ru-RU", { timeZone: "Asia/Tashkent" });

/**
 * The student-facing bot. A message is an answer to the lesson the student has open, or else a question for the
 * assistant. Both run in the background after a quick acknowledgement, so one slow model call neither blocks other
 * students nor outlasts a webhook's timeout; `drain()` waits for them (tests, shutdown).
 */
export function createBot(deps: BotDeps): { bot: Bot<BotContext>; drain: () => Promise<void> } {
  const { sql, llm, logger } = deps;
  const bot = new Bot<BotContext>(deps.token, deps.botInfo ? { botInfo: deps.botInfo } : {});
  /** Students with an answer or a question in work: a second message waits instead of racing the first. */
  const busy = new Set<number>();
  const pending = new Set<Promise<void>>();
  let budgetAlertDay = "";

  async function notifyAdmin(text: string): Promise<void> {
    try {
      await bot.api.sendMessage(deps.adminId, text);
    } catch (error) {
      logger.error({ err: error }, "admin alert failed");
    }
  }

  async function alertBudgetOnce(spent: number): Promise<void> {
    if (budgetAlertDay === tashkentDay()) return;
    budgetAlertDay = tashkentDay();
    await notifyAdmin(ADMIN.budget(spent, deps.dailyBudgetUsd));
  }

  /** Runs model work after the handler returns, one job per student at a time. */
  function inBackground(studentId: number, job: () => Promise<void>): void {
    busy.add(studentId);
    const task = job().finally(() => busy.delete(studentId));
    pending.add(task);
    void task.finally(() => pending.delete(task));
  }

  /** The list is where the student leaves a lesson: from here on a message is a question, not an answer. */
  async function showLessons(ctx: BotContext, before?: string): Promise<void> {
    await setCurrentLesson(sql, ctx.student.id, null);
    const { text, keyboard } = lessonsMessage(await listLessonsWithProgress(sql, ctx.student.id));
    await ctx.reply(before ? `${before}\n\n${text}` : text, { reply_markup: keyboard });
  }

  async function progressOn(studentId: number, lessonId: number) {
    const lessons = await listLessonsWithProgress(sql, studentId);
    return lessons.find((l) => l.id === lessonId)?.progress ?? "new";
  }

  // First, so it covers polling and webhooks alike (`bot.catch` sees only polling errors, and an error escaping to a
  // webhook makes Telegram resend the update).
  bot.use(async (ctx, next) => {
    try {
      await next();
    } catch (error) {
      logger.error({ err: error, update: ctx.update.update_id }, "handler failed");
      await notifyAdmin(ADMIN.error(errorMessage(error)));
    }
  });

  // Event logs carry ids and outcomes only: never a student's name or the text they sent.

  // Private chats only; every update refreshes the student's row and the first one alerts the owner.
  bot.use(async (ctx, next) => {
    if (!ctx.from || ctx.from.is_bot || (ctx.chat && ctx.chat.type !== "private")) return;
    const name = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(" ");
    const { created, ...student } = await upsertStudent(sql, { tgId: ctx.from.id, name });
    ctx.student = student;
    if (created) {
      logger.info({ studentId: student.id }, "student joined");
      await notifyAdmin(ADMIN.newStudent(name, ctx.from.id));
    }
    await next();
  });

  bot.command("start", (ctx) => showLessons(ctx, INTRO));

  bot.callbackQuery("lessons", async (ctx) => {
    await ctx.answerCallbackQuery();
    await showLessons(ctx);
  });

  bot.callbackQuery(/^lesson:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const lesson = await getLesson(sql, Number(ctx.match[1]));
    if (!lesson) return showLessons(ctx);
    const progress = await progressOn(ctx.student.id, lesson.id);
    await setCurrentLesson(sql, ctx.student.id, progress === "new" || progress === "in_progress" ? lesson.id : null);
    logger.info({ studentId: ctx.student.id, lessonId: lesson.id, progress }, "lesson opened");
    const { text, keyboard } = lessonCard(lesson, progress);
    await ctx.reply(text, { parse_mode: "HTML", reply_markup: keyboard });
  });

  bot.callbackQuery(/^curator:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const lessonId = Number(ctx.match[1]);
    const result = await requestCurator(sql, ctx.student.id, lessonId);
    if (result === "escalated" && ctx.student.current_lesson_id === lessonId) {
      await setCurrentLesson(sql, ctx.student.id, null);
    }
    logger.info({ studentId: ctx.student.id, lessonId, result }, "curator requested");
    await ctx.reply(CURATOR_REPLY[result]);
    if (result === "escalated") {
      const lesson = await getLesson(sql, lessonId);
      await notifyAdmin(
        ADMIN.queued({ reason: "requested", name: ctx.student.name, lessonTitle: lesson?.title ?? null }),
      );
    }
  });

  async function askAssistant(ctx: BotContext, chatId: number, question: string, receivedAt: Date): Promise<void> {
    const { student } = ctx;
    const spent = await spentTodayUsd(sql);
    const refusal = questionRefusal({
      busy: busy.has(student.id),
      length: question.length,
      messagesLastHour: await messagesInLastHour(sql, student.id),
      spentTodayUsd: spent,
      dailyBudgetUsd: deps.dailyBudgetUsd,
    });
    if (refusal) {
      if (refusal === "budget") await alertBudgetOnce(spent);
      logger.info({ studentId: student.id, refusal }, "question refused");
      return void (await ctx.reply(REFUSAL[refusal]));
    }

    logger.info({ studentId: student.id, chars: question.length }, "question received");
    await bot.api.sendChatAction(chatId, "typing");
    inBackground(student.id, async () => {
      try {
        const reply = await answerQuestion({ sql, agent: deps.agent }, { studentId: student.id, question, receivedAt });
        const { steps, tools, escalation } = reply;
        const ms = Date.now() - receivedAt.getTime();
        logger.info({ studentId: student.id, steps, tools, escalation, ms }, "question answered");
        await bot.api.sendMessage(chatId, assistantMessage(reply), { reply_markup: backToLessons() });
        if (escalation) await notifyAdmin(ADMIN.queued({ reason: escalation, name: student.name, lessonTitle: null }));
      } catch (error) {
        logger.error({ err: error, studentId: student.id }, "assistant failed");
        await notifyAdmin(ADMIN.error(errorMessage(error)));
        await bot.api.sendMessage(chatId, ASSISTANT.failed).catch(() => {});
      }
    });
  }

  bot.on("message:text", async (ctx) => {
    const text = ctx.message.text;
    if (text.startsWith("/")) return void (await ctx.reply(SERVICE.unknownCommand));
    const receivedAt = new Date();
    const { student } = ctx;
    const chatId = ctx.chat.id;

    const lesson = student.current_lesson_id ? await getLesson(sql, student.current_lesson_id) : undefined;
    if (!lesson) return askAssistant(ctx, chatId, text, receivedAt);

    const spent = await spentTodayUsd(sql);
    const refusal = answerRefusal({
      busy: busy.has(student.id),
      lessonProgress: await progressOn(student.id, lesson.id),
      length: text.length,
      answersLastHour: await messagesInLastHour(sql, student.id),
      spentTodayUsd: spent,
      dailyBudgetUsd: deps.dailyBudgetUsd,
    });
    if (refusal) {
      if (refusal === "budget") await alertBudgetOnce(spent);
      logger.info({ studentId: student.id, refusal }, "answer refused");
      if (refusal === "no_lesson" || refusal === "lesson_done") return showLessons(ctx, REFUSAL[refusal]);
      return void (await ctx.reply(REFUSAL[refusal]));
    }

    logger.info({ studentId: student.id, lessonId: lesson.id, chars: text.length }, "answer received");
    await ctx.reply(SERVICE.checking);
    inBackground(student.id, async () => {
      try {
        const graded = await gradeAnswer({ sql, llm }, { studentId: student.id, lesson, answer: text, receivedAt });
        const { status, reason } = graded.verdict;
        const ms = Date.now() - receivedAt.getTime();
        logger.info({ studentId: student.id, lessonId: lesson.id, status, reason, ms }, "answer graded");
        const message = verdictMessage({ ...graded, lesson });
        await bot.api.sendMessage(chatId, message.text, { parse_mode: "HTML", reply_markup: message.keyboard });
        if (status === "escalated" && reason !== null) {
          await notifyAdmin(ADMIN.queued({ reason, name: student.name, lessonTitle: lesson.title }));
        }
      } catch (error) {
        logger.error({ err: error, studentId: student.id }, "grading failed");
        await notifyAdmin(ADMIN.error(errorMessage(error)));
        await bot.api.sendMessage(chatId, SERVICE.failed).catch(() => {});
      }
    });
  });

  bot.on("message", (ctx) => ctx.reply(SERVICE.textOnly));

  return {
    bot,
    drain: async () => {
      await Promise.allSettled([...pending]);
    },
  };
}
