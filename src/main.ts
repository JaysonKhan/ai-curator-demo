import { serve } from "@hono/node-server";
import { type InlineKeyboard, webhookCallback } from "grammy";
import { pino } from "pino";
import { createBot } from "./bot/bot.ts";
import { loadConfig } from "./config.ts";
import { createDb } from "./db/client.ts";
import { GRADER_MODEL } from "./grading/grader.ts";
import { createAnthropicLlm } from "./llm/anthropic.ts";
import { withAgentRecording, withRecording } from "./llm/record.ts";
import { startNudgeTimer } from "./nudges/send.ts";
import { createWebApp } from "./web/app.ts";

// Local run: long polling. Production (WEBHOOK_URL set): Telegram posts updates to /telegram; the webhook itself is
// registered once by `npm run set-webhook`, never here, so a local run cannot take production's updates.
const config = loadConfig();
const logger = pino({ level: config.LOG_LEVEL });
const sql = createDb(config.DATABASE_URL);
// One model for both: the grader and the assistant (PLAN 7.2), every call recorded for the panel and the budget.
const claude = createAnthropicLlm({ model: GRADER_MODEL });
const llm = withRecording(claude, sql);
const agent = withAgentRecording(claude, sql);
const { bot, drain } = createBot({
  token: config.BOT_TOKEN,
  sql,
  llm,
  agent,
  adminId: config.ADMIN_TG_ID,
  dailyBudgetUsd: config.DAILY_BUDGET_USD,
  logger,
});

// The bot answers in the background, so a handler is quick; past grammY's 10 s it answers Telegram anyway ("return")
// rather than failing, which would make Telegram send the same update again.
const webhook = config.WEBHOOK_SECRET
  ? webhookCallback(bot, "hono", { secretToken: config.WEBHOOK_SECRET, onTimeout: "return" })
  : undefined;

/** A message to a student from outside a handler (the panel, nudges); their private chat id is their Telegram id. */
async function sendToStudent(tgId: number, text: string, keyboard?: InlineKeyboard): Promise<void> {
  await bot.api.sendMessage(tgId, text, { parse_mode: "HTML", ...(keyboard ? { reply_markup: keyboard } : {}) });
}

const web = createWebApp({
  sql,
  logger,
  ...(config.WEBHOOK_URL && webhook ? { webhook } : {}),
  dashboardToken: config.DASHBOARD_TOKEN,
  minutesPerReview: config.MINUTES_PER_REVIEW,
  review: { token: config.REVIEW_TOKEN, file: config.REVIEW_FILE },
  sendToStudent,
});
// Hourly nudge rounds (PLAN 11, stage 7). One process on one machine, so a nudge is never sent twice.
const stopNudges = startNudgeTimer({ sql, logger, send: sendToStudent });
// The address is not logged: the panel's path is its password.
const server = serve({ fetch: web.fetch, port: config.PORT }, (info) =>
  logger.info({ port: info.port }, "web server started"),
);

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, "stopping: finishing answers being graded");
  stopNudges();
  await bot.stop();
  server.close();
  await drain();
  await sql.end();
}
process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

if (config.WEBHOOK_URL) {
  await bot.init();
  logger.info({ username: bot.botInfo.username, model: GRADER_MODEL }, "bot started (webhook)");
} else {
  await bot.start({
    onStart: (info) => logger.info({ username: info.username, model: GRADER_MODEL }, "bot started (long polling)"),
  });
}
