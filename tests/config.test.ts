import { describe, expect, it } from "vitest";
import { loadConfig, loadDbConfig } from "../src/config.ts";

const valid = {
  DATABASE_URL: "postgres://ai_curator@127.0.0.1:5432/ai_curator_dev",
  BOT_TOKEN: "123456:secret-token-value",
  ADMIN_TG_ID: "42",
  ANTHROPIC_API_KEY: "sk-test-key-value",
  DASHBOARD_TOKEN: "dashboard-token-0123456789abcdef",
  REVIEW_TOKEN: "review-token-0123456789abcdef",
};

describe("loadConfig", () => {
  it("parses a valid env, coercing numbers and filling defaults", () => {
    const config = loadConfig(valid);
    expect(config.ADMIN_TG_ID).toBe(42);
    expect(config.BOT_TOKEN).toBe(valid.BOT_TOKEN);
    expect(config.LOG_LEVEL).toBe("info");
    expect(config.DAILY_BUDGET_USD).toBe(2);
  });

  it("takes the daily LLM budget from the env", () => {
    expect(loadConfig({ ...valid, DAILY_BUDGET_USD: "0.5" }).DAILY_BUDGET_USD).toBe(0.5);
    expect(() => loadConfig({ ...valid, DAILY_BUDGET_USD: "0" })).toThrow(/DAILY_BUDGET_USD/);
  });

  it("serves the panel on a port, with five minutes a review unless the env says otherwise", () => {
    const config = loadConfig(valid);
    expect(config.PORT).toBe(3000);
    expect(config.MINUTES_PER_REVIEW).toBe(5);
    expect(loadConfig({ ...valid, PORT: "8080", MINUTES_PER_REVIEW: "7" })).toMatchObject({
      PORT: 8080,
      MINUTES_PER_REVIEW: 7,
    });
  });

  it("refuses a panel token short enough to guess", () => {
    expect(() => loadConfig({ ...valid, DASHBOARD_TOKEN: "short" })).toThrow(/DASHBOARD_TOKEN/);
    expect(() => loadConfig({ ...valid, REVIEW_TOKEN: "short" })).toThrow(/REVIEW_TOKEN/);
  });

  it("runs on long polling unless a webhook address is given, and then needs its secret", () => {
    expect(loadConfig(valid).WEBHOOK_URL).toBeUndefined();
    const webhook = {
      ...valid,
      WEBHOOK_URL: "https://curator.example.dev",
      WEBHOOK_SECRET: "webhook-secret-0123456789abcdef",
    };
    expect(loadConfig(webhook)).toMatchObject({ WEBHOOK_URL: "https://curator.example.dev" });
    expect(() => loadConfig({ ...webhook, WEBHOOK_SECRET: "" })).toThrow(/WEBHOOK_SECRET/);
    expect(() => loadConfig({ ...webhook, WEBHOOK_SECRET: "short" })).toThrow(/WEBHOOK_SECRET/);
    expect(() => loadConfig({ ...webhook, WEBHOOK_URL: "http://curator.example.dev" })).toThrow(/WEBHOOK_URL/);
  });

  it("reads the analysis draft from private/ unless told otherwise", () => {
    expect(loadConfig(valid).REVIEW_FILE).toBe("private/review.md");
    expect(loadConfig({ ...valid, REVIEW_FILE: "/app/review.md" }).REVIEW_FILE).toBe("/app/review.md");
  });

  it("names every missing key in one error", () => {
    expect(() => loadConfig({ DATABASE_URL: valid.DATABASE_URL })).toThrow(
      /BOT_TOKEN[\s\S]*ADMIN_TG_ID[\s\S]*ANTHROPIC_API_KEY/,
    );
  });

  it("treats an empty value from .env.example as missing", () => {
    expect(() => loadConfig({ ...valid, BOT_TOKEN: "" })).toThrow(/BOT_TOKEN/);
  });

  it("never puts a secret value into the error", () => {
    let message = "";
    try {
      loadConfig({ ...valid, ADMIN_TG_ID: "not-a-number" });
    } catch (error) {
      message = String(error);
    }
    expect(message).toMatch(/ADMIN_TG_ID/);
    expect(message).not.toContain(valid.BOT_TOKEN);
    expect(message).not.toContain(valid.ANTHROPIC_API_KEY);
    expect(message).not.toContain("not-a-number");
  });
});

describe("loadDbConfig", () => {
  it("needs only DATABASE_URL, so migrations run without bot secrets", () => {
    expect(loadDbConfig({ DATABASE_URL: valid.DATABASE_URL }).DATABASE_URL).toBe(valid.DATABASE_URL);
  });

  it("rejects a value that is not a postgres URL", () => {
    expect(() => loadDbConfig({ DATABASE_URL: "localhost" })).toThrow(/DATABASE_URL/);
  });
});
