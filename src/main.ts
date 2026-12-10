import { serve } from "@hono/node-server";
import { pino } from "pino";
import { createBot } from "./bot/bot.ts";
import { loadConfig } from "./config.ts";
import { createDb } from "./db/client.ts";
import { GRADER_MODEL } from "./grading/grader.ts";
import { createAnthropicLlm } from "./llm/anthropic.ts";
import { withAgentRecording, withRecording } from "./llm/record.ts";
import { createWebApp } from "./web/app.ts";

// Local run: long polling. Production switches to a webhook in stage 9.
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

const web = createWebApp({
  sql,
  logger,
  dashboardToken: config.DASHBOARD_TOKEN,
  minutesPerReview: config.MINUTES_PER_REVIEW,
  review: { token: config.REVIEW_TOKEN, file: config.REVIEW_FILE },
  sendToStudent: async (tgId, text, keyboard) => {
    await bot.api.sendMessage(tgId, text, { parse_mode: "HTML", ...(keyboard ? { reply_markup: keyboard } : {}) });
  },
});
// The address is not logged: the panel's path is its password.
const server = serve({ fetch: web.fetch, port: config.PORT }, (info) =>
  logger.info({ port: info.port }, "web server started"),
);

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, "stopping: finishing answers being graded");
  await bot.stop();
  server.close();
  await drain();
  await sql.end();
}
process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

await bot.start({
  onStart: (info) => logger.info({ username: info.username, model: GRADER_MODEL }, "bot started (long polling)"),
});
