import { webhookCallback } from "grammy";
import type { BotFullInfo } from "grammy/types";
import { pino } from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createBot } from "../../src/bot/bot.ts";
import { INTRO } from "../../src/bot/texts.ts";
import { createDb } from "../../src/db/client.ts";
import { seedLessons } from "../../src/db/seed.ts";
import { createWebApp, type WebDeps } from "../../src/web/app.ts";
import { freshSchema, testDb, truncateAll } from "../helpers/db.ts";
import { fakeAgent, fakeLlm } from "../helpers/llm.ts";

const sql = testDb();
beforeAll(() => freshSchema(sql));
beforeEach(async () => {
  await truncateAll(sql);
  await seedLessons(sql);
});
afterAll(() => sql.end());

const SECRET = "webhook-secret-0123456789abcdef";
const logger = pino({ level: "silent" });

function webApp(overrides: Partial<WebDeps> = {}) {
  return createWebApp({
    sql,
    logger,
    dashboardToken: "panel-token-0123456789abcdef",
    minutesPerReview: 5,
    review: { token: "review-token-0123456789abcdef", file: "missing.md" },
    sendToStudent: async () => {},
    ...overrides,
  });
}

/** A real bot behind the webhook route; its Telegram calls stay in `sent`. */
function withBot() {
  const { bot } = createBot({
    token: "123:test",
    sql,
    llm: fakeLlm([]).llm,
    agent: fakeAgent([]).agent,
    adminId: 999,
    dailyBudgetUsd: 2,
    logger,
    botInfo: { id: 1, is_bot: true, first_name: "Куратор", username: "curator_test_bot" } as unknown as BotFullInfo,
  });
  const sent: { method: string; payload: Record<string, unknown> }[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    sent.push({ method, payload: payload as Record<string, unknown> });
    return { ok: true, result: true } as never;
  });
  const app = webApp({ webhook: webhookCallback(bot, "hono", { secretToken: SECRET }) });
  return { app, sent };
}

const start = {
  update_id: 1,
  message: {
    message_id: 1,
    date: Math.floor(Date.now() / 1000),
    chat: { id: 100, type: "private", first_name: "Анна" },
    from: { id: 100, is_bot: false, first_name: "Анна" },
    text: "/start",
    entities: [{ type: "bot_command", offset: 0, length: 6 }],
  },
};

const post = (app: ReturnType<typeof webApp>, headers: Record<string, string> = {}) =>
  app.request("/telegram", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(start),
  });

describe("telegram webhook", () => {
  it("handles an update that carries the secret", async () => {
    const { app, sent } = withBot();
    const res = await post(app, { "X-Telegram-Bot-Api-Secret-Token": SECRET });
    expect(res.status).toBe(200);
    expect(await sql`select tg_id from students`).toEqual([{ tg_id: 100 }]);
    expect(sent.some((s) => s.method === "sendMessage" && String(s.payload.text).startsWith(INTRO))).toBe(true);
  });

  it("refuses an update without the secret, touching nothing", async () => {
    const { app, sent } = withBot();
    expect((await post(app)).status).toBe(401);
    expect((await post(app, { "X-Telegram-Bot-Api-Secret-Token": "wrong" })).status).toBe(401);
    expect(await sql`select id from students`).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("does not exist in polling mode", async () => {
    expect((await post(webApp(), { "X-Telegram-Bot-Api-Secret-Token": SECRET })).status).toBe(404);
  });
});

describe("health", () => {
  it("is ok while the database answers", async () => {
    const res = await webApp().request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("says so when the database does not answer", async () => {
    const down = createDb("postgres://nobody@127.0.0.1:1/none");
    try {
      const res = await webApp({ sql: down }).request("/health");
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ ok: false });
    } finally {
      await down.end();
    }
  });
});
