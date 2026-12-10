import { describe, expect, it } from "vitest";
import { WEBHOOK_PATH, webhookSettings } from "../../src/bot/webhook.ts";

describe("webhookSettings", () => {
  it("points Telegram at the app's route with the secret and only the updates the bot handles", () => {
    expect(webhookSettings({ WEBHOOK_URL: "https://curator.example.dev/", WEBHOOK_SECRET: "s".repeat(32) })).toEqual({
      url: `https://curator.example.dev${WEBHOOK_PATH}`,
      options: { secret_token: "s".repeat(32), allowed_updates: ["message", "callback_query"] },
    });
  });

  it("refuses to run without an address and a secret", () => {
    expect(() => webhookSettings({ WEBHOOK_URL: undefined, WEBHOOK_SECRET: undefined })).toThrow(/WEBHOOK_URL/);
  });
});
