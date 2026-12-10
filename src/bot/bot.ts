import { Bot, type Context } from "grammy";
import type { BotFullInfo } from "grammy/types";
import type { Logger } from "pino";
import type { Sql } from "postgres";
import { getLesson, listLessonsWithProgress, type Student, setCurrentLesson, upsertStudent } from "../db/queries.ts";
import { answersInLastHour, requestCurator } from "../db/submissions.ts";
import type { Llm } from "../llm/llm.ts";
import { spentTodayUsd } from "../llm/record.ts";
import { answerRefusal, gradeAnswer } from "./answer.ts";
import { ADMIN, CURATOR_REPLY, INTRO, lessonCard, lessonsMessage, REFUSAL, SERVICE, verdictMessage } from "./texts.ts";

type BotContext = Context & { student: Student };

export interface BotDeps {
  token: string;
  sql: Sql;
  llm: Llm;
  /** Owner's Telegram id: new-student, error and budget alerts. */
  adminId: number;
  dailyBudgetUsd: number;
  logger: Logger;
  /** Set in tests so the bot does not call getMe. */
  botInfo?: BotFullInfo;
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));
const tashkentDay = () => new Date().toLocaleDateString("ru-RU", { timeZone: "Asia/Tashkent" });

/**
 * The student-facing bot. Grading runs in the background after a quick acknowledgement, so one slow model call
 * neither blocks other students nor outlasts a webhook's timeout; `drain()` waits for it (tests, shutdown).
 */
export function createBot(deps: BotDeps): { bot: Bot<BotContext>; drain: () => Promise<void> } {
  const { sql, llm, logger } = deps;
  const bot = new Bot<BotContext>(deps.token, deps.botInfo ? { botInfo: deps.botInfo } : {});
  /** Students with an answer being graded: a second message waits instead of racing the first. */
  const grading = new Set<number>();
  const pending = new Set<Promise<void>>();
  let budgetAlertDay = "";

  async function notifyAdmin(text: string): Promise<void> {
    try {
      await bot.api.sendMessage(deps.adminId, text);
    } catch (error) {
      logger.error({ err: error }, "admin alert failed");
    }
  }

  async function showLessons(ctx: BotContext, before?: string): Promise<void> {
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
    if (progress === "new" || progress === "in_progress") await setCurrentLesson(sql, ctx.student.id, lesson.id);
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

  bot.on("message:text", async (ctx) => {
    const answer = ctx.message.text;
    if (answer.startsWith("/")) return void (await ctx.reply(SERVICE.unknownCommand));
    const receivedAt = new Date();
    const { student } = ctx;

    const lesson = student.current_lesson_id ? await getLesson(sql, student.current_lesson_id) : undefined;
    const spent = await spentTodayUsd(sql);
    const refusal = answerRefusal({
      busy: grading.has(student.id),
      lessonProgress: lesson ? await progressOn(student.id, lesson.id) : null,
      length: answer.length,
      answersLastHour: await answersInLastHour(sql, student.id),
      spentTodayUsd: spent,
      dailyBudgetUsd: deps.dailyBudgetUsd,
    });
    if (refusal || !lesson) {
      if (refusal === "budget" && budgetAlertDay !== tashkentDay()) {
        budgetAlertDay = tashkentDay();
        await notifyAdmin(ADMIN.budget(spent, deps.dailyBudgetUsd));
      }
      logger.info({ studentId: student.id, refusal: refusal ?? "no_lesson" }, "answer refused");
      const text = REFUSAL[refusal ?? "no_lesson"];
      if (refusal === "no_lesson" || refusal === "lesson_done") return showLessons(ctx, text);
      return void (await ctx.reply(text));
    }

    grading.add(student.id);
    logger.info({ studentId: student.id, lessonId: lesson.id, chars: answer.length }, "answer received");
    await ctx.reply(SERVICE.checking);
    const chatId = ctx.chat.id;
    const task = (async () => {
      try {
        const graded = await gradeAnswer({ sql, llm }, { studentId: student.id, lesson, answer, receivedAt });
        const { status, reason } = graded.verdict;
        const ms = Date.now() - receivedAt.getTime();
        logger.info({ studentId: student.id, lessonId: lesson.id, status, reason, ms }, "answer graded");
        const { text, keyboard } = verdictMessage({ ...graded, lesson });
        await bot.api.sendMessage(chatId, text, { parse_mode: "HTML", reply_markup: keyboard });
        if (status === "escalated" && reason !== null) {
          await notifyAdmin(ADMIN.queued({ reason, name: student.name, lessonTitle: lesson.title }));
        }
      } catch (error) {
        logger.error({ err: error, studentId: student.id }, "grading failed");
        await notifyAdmin(ADMIN.error(errorMessage(error)));
        await bot.api.sendMessage(chatId, SERVICE.failed).catch(() => {});
      } finally {
        grading.delete(student.id);
      }
    })();
    pending.add(task);
    void task.finally(() => pending.delete(task));
  });

  bot.on("message", (ctx) => ctx.reply(SERVICE.textOnly));

  return {
    bot,
    drain: async () => {
      await Promise.allSettled([...pending]);
    },
  };
}
