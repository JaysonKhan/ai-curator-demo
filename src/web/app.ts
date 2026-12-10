import { timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { InlineKeyboard } from "grammy";
import { type Context, Hono } from "hono";
import type { Logger } from "pino";
import type { Sql } from "postgres";
import { curatorDecisionMessage } from "../bot/texts.ts";
import { WEBHOOK_PATH } from "../bot/webhook.ts";
import {
  type CuratorAction,
  listStudents,
  metrics,
  openQueue,
  recentSubmissions,
  resolveQueueItem,
} from "../db/curator.ts";
import { sendNudges, simulateSilence } from "../nudges/send.ts";
import { panelPage } from "./panel.ts";
import { reviewPage } from "./review.ts";

export interface WebDeps {
  sql: Sql;
  logger: Logger;
  /** The panel lives at /c/<token>: whoever has the link is the curator (a demo, see README «Ограничения»). */
  dashboardToken: string;
  minutesPerReview: number;
  /** The written analysis at /r/<token>, rendered from a Markdown file read on each request. */
  review: { token: string; file: string };
  /** grammY's webhook handler in production (POST /telegram); absent on long polling. */
  webhook?: (c: Context) => Promise<Response>;
  /** A Telegram message to a student; their private chat id is their Telegram id. Text is Telegram HTML. */
  sendToStudent: (tgId: number, text: string, keyboard?: InlineKeyboard) => Promise<void>;
}

const ACTIONS = new Set<CuratorAction>(["accept", "return", "reply"]);

/** Compares in constant time, so the token cannot be guessed a character at a time from response times. */
function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createWebApp(deps: WebDeps): Hono {
  const { sql, logger } = deps;
  const app = new Hono();

  app.use("*", async (c, next) => {
    await next();
    c.res.headers.set("X-Robots-Tag", "noindex, nofollow");
  });

  app.get("/robots.txt", (c) => c.text("User-agent: *\nDisallow: /\n"));

  // Fly's health check: the machine is healthy when it can reach its database.
  app.get("/health", async (c) => {
    try {
      await sql`select 1`;
      return c.json({ ok: true });
    } catch (error) {
      logger.warn({ err: error }, "health check: database unreachable");
      return c.json({ ok: false }, 503);
    }
  });

  app.post(WEBHOOK_PATH, (c) => (deps.webhook ? deps.webhook(c) : c.notFound()));

  app.get("/c/:token", async (c) => {
    const token = c.req.param("token");
    if (!sameSecret(token, deps.dashboardToken)) return c.notFound();
    const done = c.req.query("done");
    const error = c.req.query("error");
    const flash = error ? { kind: "error" as const, key: error } : done ? { kind: "done" as const, key: done } : null;
    const [m, queue, submissions, students] = await Promise.all([
      metrics(sql, { minutesPerReview: deps.minutesPerReview }),
      openQueue(sql),
      recentSubmissions(sql),
      listStudents(sql),
    ]);
    return c.html(panelPage({ token, metrics: m, queue, submissions, students, flash }));
  });

  app.get("/r/:token", async (c) => {
    if (!sameSecret(c.req.param("token"), deps.review.token)) return c.notFound();
    const markdown = await readFile(deps.review.file, "utf8").catch(() => null);
    if (markdown === null) return c.notFound();
    return c.html(reviewPage(markdown, `/c/${deps.dashboardToken}`));
  });

  app.post("/c/:token/queue/:id/:action", async (c) => {
    const token = c.req.param("token");
    const id = Number(c.req.param("id"));
    const action = c.req.param("action") as CuratorAction;
    if (!sameSecret(token, deps.dashboardToken) || !Number.isInteger(id) || !ACTIONS.has(action)) return c.notFound();
    const body = await c.req.parseBody();
    const comment = typeof body.comment === "string" ? body.comment : null;

    const panel = `/c/${token}`;
    const result = await resolveQueueItem(sql, id, action, comment);
    if (typeof result === "string") return c.redirect(`${panel}?error=${result}`, 303);
    logger.info({ queueId: id, action }, "curator decided");
    const { text, keyboard } = curatorDecisionMessage(result);
    try {
      await deps.sendToStudent(result.tgId, text, keyboard);
    } catch (error) {
      logger.error({ err: error, queueId: id }, "curator decision not delivered");
      return c.redirect(`${panel}?error=send_failed`, 303);
    }
    return c.redirect(`${panel}?done=${action}`, 303);
  });

  // Demo step 8 (PLAN 4): the student goes five days back in time and the nudge round runs for them at once, at any
  // hour, so the reviewer sees the nudge without waiting three days.
  app.post("/c/:token/silence", async (c) => {
    const token = c.req.param("token");
    if (!sameSecret(token, deps.dashboardToken)) return c.notFound();
    const body = await c.req.parseBody();
    const studentId = Number(body.studentId);
    const back = (outcome: string) => c.redirect(`/c/${token}?${outcome}#nudges`, 303);

    if (!Number.isInteger(studentId) || !(await simulateSilence(sql, studentId, 5))) return back("error=no_student");
    logger.info({ studentId }, "silence simulated");
    const [result] = await sendNudges({ sql, logger, send: deps.sendToStudent }, new Date(), { studentId });
    if (!result) return back("error=nudge_none");
    return back(result.delivered ? "done=nudge_sent" : "error=nudge_failed");
  });

  return app;
}
