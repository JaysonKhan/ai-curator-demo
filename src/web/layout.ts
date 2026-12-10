import { html } from "hono/html";

/** Shared document shell. Page styles are static templates supplied by the renderer. */
export function layout(title: string, body: unknown, styles: ReturnType<typeof html>) {
  return html`<!doctype html>
    <html lang="ru">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex, nofollow" />
        <title>${title}</title>
        ${styles}
      </head>
      <body>
        ${body}
      </body>
    </html>`;
}

/** Times as the owner and the curator read them: Tashkent. */
export function formatTime(date: Date): string {
  return date.toLocaleString("ru-RU", {
    timeZone: "Asia/Tashkent",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
