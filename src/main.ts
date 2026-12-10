import { pino } from "pino";
import { createBot } from "./bot/bot.ts";
import { loadConfig } from "./config.ts";
import { createDb } from "./db/client.ts";
import { GRADER_MODEL } from "./grading/grader.ts";
import { createAnthropicLlm } from "./llm/anthropic.ts";
import { withRecording } from "./llm/record.ts";

// Local run: long polling. Production switches to a webhook in stage 9.
const config = loadConfig();
const logger = pino({ level: config.LOG_LEVEL });
const sql = createDb(config.DATABASE_URL);
const llm = withRecording(createAnthropicLlm({ model: GRADER_MODEL }), sql);
const { bot, drain } = createBot({
  token: config.BOT_TOKEN,
  sql,
  llm,
  adminId: config.ADMIN_TG_ID,
  dailyBudgetUsd: config.DAILY_BUDGET_USD,
  logger,
});

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, "stopping: finishing answers being graded");
  await bot.stop();
  await drain();
  await sql.end();
}
process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

await bot.start({
  onStart: (info) => logger.info({ username: info.username, model: GRADER_MODEL }, "bot started (long polling)"),
});
