import { z } from "zod";

/** `.env.example` ships keys with empty values; an empty value means "not set", not "set to empty". */
const required = z.string().trim().min(1, "required");

/** A secret path segment: long enough that it cannot be guessed. */
const urlToken = z
  .string()
  .trim()
  .min(24, "at least 24 characters")
  .regex(/^[\w-]+$/, "letters, digits, - and _ only");

const dbSchema = z.object({
  DATABASE_URL: z.url({
    protocol: /^postgres(ql)?$/,
    error: "must be a postgres:// URL",
  }),
});

const appSchema = dbSchema.extend({
  BOT_TOKEN: required,
  /** Owner's Telegram id: gets "new user", error and budget alerts. */
  ADMIN_TG_ID: z.coerce.number().int().positive(),
  /** Read by the Anthropic SDK itself; required here so a missing key stops the bot at start, not at a student. */
  ANTHROPIC_API_KEY: required,
  /** The bot is public: past this spend per day (Tashkent) it stops calling the model and alerts the owner. */
  DAILY_BUDGET_USD: z.coerce.number().positive().default(2),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  /** HTTP server: the curator panel, the review page, later the webhook and /health. */
  PORT: z.coerce.number().int().positive().default(3000),
  /** The panel lives at /c/<DASHBOARD_TOKEN>. */
  DASHBOARD_TOKEN: urlToken,
  /** Minutes a curator spends on one answer: an assumption the panel marks as such. */
  MINUTES_PER_REVIEW: z.coerce.number().positive().default(5),
  /** The written analysis lives at /r/<REVIEW_TOKEN>. */
  REVIEW_TOKEN: urlToken,
  /** Its Markdown source: private/, never committed (CLAUDE.md). */
  REVIEW_FILE: z.string().min(1).default("private/review.md"),
});

export type DbConfig = z.infer<typeof dbSchema>;
export type Config = z.infer<typeof appSchema>;

type Env = Record<string, string | undefined>;

function parse<T extends z.ZodType>(schema: T, env: Env): z.infer<T> {
  const result = schema.safeParse(env);
  if (result.success) return result.data;
  // Key names and zod's generic messages only: an echoed value could be a secret that lands in a log.
  const problems = result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  throw new Error(`Invalid environment:\n  ${problems.join("\n  ")}`);
}

/** Only what migrations and seeding need, so they run without bot secrets (CI, tests). */
export function loadDbConfig(env: Env = process.env): DbConfig {
  return parse(dbSchema, env);
}

export function loadConfig(env: Env = process.env): Config {
  return parse(appSchema, env);
}
