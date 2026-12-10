import { Api } from "grammy";
import { z } from "zod";

/** Where Telegram posts updates in production (src/web/app.ts). */
export const WEBHOOK_PATH = "/telegram";

/** setWebhook's arguments: the app's route, the secret Telegram echoes in a header, and the updates the bot handles. */
export function webhookSettings(env: { WEBHOOK_URL?: string | undefined; WEBHOOK_SECRET?: string | undefined }) {
  if (!env.WEBHOOK_URL || !env.WEBHOOK_SECRET) throw new Error("WEBHOOK_URL and WEBHOOK_SECRET must both be set");
  return {
    url: `${env.WEBHOOK_URL.replace(/\/+$/, "")}${WEBHOOK_PATH}`,
    options: { secret_token: env.WEBHOOK_SECRET, allowed_updates: ["message" as const, "callback_query" as const] },
  };
}

// Run by the owner once after the first deploy (README): `npm run set-webhook`, or `npm run set-webhook -- --delete`
// to go back to long polling for local work. Never run on start: a local `npm run dev` must not steal production's
// webhook.
if (import.meta.main) {
  const env = z
    .object({ BOT_TOKEN: z.string().min(1), WEBHOOK_URL: z.string().optional(), WEBHOOK_SECRET: z.string().optional() })
    .parse(process.env);
  const api = new Api(env.BOT_TOKEN);
  if (process.argv.includes("--delete")) {
    await api.deleteWebhook();
    console.log("webhook deleted: the bot is back on long polling");
  } else {
    const { url, options } = webhookSettings(env);
    await api.setWebhook(url, options);
    const info = await api.getWebhookInfo();
    console.log(`webhook set: ${info.url}, pending updates: ${info.pending_update_count}`);
  }
}
