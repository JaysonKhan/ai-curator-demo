import { z } from "zod";

/** `.env.example` ships keys with empty values; an empty value means "not set", not "set to empty". */
const required = z.string().trim().min(1, "required");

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
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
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
