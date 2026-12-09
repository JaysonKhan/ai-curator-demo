import { describe, expect, it } from "vitest";
import { loadConfig, loadDbConfig } from "../src/config.ts";

const valid = {
  DATABASE_URL: "postgres://ai_curator@127.0.0.1:5432/ai_curator_dev",
  BOT_TOKEN: "123456:secret-token-value",
  ADMIN_TG_ID: "42",
};

describe("loadConfig", () => {
  it("parses a valid env, coercing numbers and filling defaults", () => {
    const config = loadConfig(valid);
    expect(config.ADMIN_TG_ID).toBe(42);
    expect(config.BOT_TOKEN).toBe(valid.BOT_TOKEN);
    expect(config.LOG_LEVEL).toBe("info");
  });

  it("names every missing key in one error", () => {
    expect(() => loadConfig({ DATABASE_URL: valid.DATABASE_URL })).toThrow(/BOT_TOKEN[\s\S]*ADMIN_TG_ID/);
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
