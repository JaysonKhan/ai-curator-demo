import { html } from "hono/html";

/** The shell of every page: no scripts, no external assets, kept out of search engines. */
export function layout(title: string, body: unknown) {
  return html`<!doctype html>
    <html lang="ru">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex, nofollow" />
        <title>${title}</title>
        <style>
          :root {
            color-scheme: light dark;
            --fg: #1d1d1f;
            --muted: #6e6e73;
            --line: #d2d2d7;
            --bg: #fff;
            --card: #f5f5f7;
            --ok: #1a7f37;
            --warn: #9a6700;
            --bad: #cf222e;
            --accent: #0969da;
          }
          @media (prefers-color-scheme: dark) {
            :root {
              --fg: #f5f5f7;
              --muted: #a1a1a6;
              --line: #3a3a3c;
              --bg: #1c1c1e;
              --card: #2c2c2e;
              --ok: #3fb950;
              --warn: #d29922;
              --bad: #f85149;
              --accent: #4493f8;
            }
          }
          * {
            box-sizing: border-box;
          }
          body {
            margin: 0 auto;
            max-width: 980px;
            padding: 24px 16px 64px;
            font:
              16px/1.5 system-ui,
              -apple-system,
              "Segoe UI",
              Roboto,
              sans-serif;
            color: var(--fg);
            background: var(--bg);
          }
          h1 {
            font-size: 26px;
            margin: 0 0 4px;
          }
          h2 {
            font-size: 20px;
            margin: 36px 0 12px;
          }
          h3 {
            font-size: 17px;
          }
          p.lead,
          .muted {
            color: var(--muted);
          }
          .cards {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
            gap: 12px;
          }
          .card {
            background: var(--card);
            border-radius: 12px;
            padding: 14px;
          }
          .card b {
            display: block;
            font-size: 24px;
          }
          .card small {
            color: var(--muted);
            display: block;
          }
          .item {
            border: 1px solid var(--line);
            border-radius: 12px;
            padding: 16px;
            margin-bottom: 16px;
          }
          .item header {
            color: var(--muted);
            font-size: 14px;
          }
          .item header b {
            color: var(--fg);
          }
          .tag {
            display: inline-block;
            padding: 1px 8px;
            border-radius: 99px;
            background: var(--card);
            font-size: 13px;
          }
          .tag.urgent {
            background: var(--bad);
            color: #fff;
          }
          pre {
            white-space: pre-wrap;
            word-wrap: break-word;
            background: var(--card);
            padding: 12px;
            border-radius: 8px;
            font: inherit;
            margin: 8px 0;
          }
          ul.criteria {
            padding-left: 0;
            list-style: none;
          }
          ul.criteria li {
            margin: 2px 0;
          }
          .met {
            color: var(--ok);
          }
          .unmet {
            color: var(--bad);
          }
          textarea {
            width: 100%;
            min-height: 72px;
            font: inherit;
            padding: 8px;
            border-radius: 8px;
            border: 1px solid var(--line);
            background: var(--bg);
            color: var(--fg);
          }
          select {
            font: inherit;
            padding: 8px;
            margin: 8px 8px 0 0;
            max-width: 100%;
            border-radius: 8px;
            border: 1px solid var(--line);
            background: var(--bg);
            color: var(--fg);
          }
          button {
            font: inherit;
            padding: 8px 14px;
            margin: 8px 8px 0 0;
            border-radius: 8px;
            border: 1px solid var(--line);
            background: var(--card);
            color: var(--fg);
            cursor: pointer;
          }
          button.primary {
            background: var(--accent);
            color: #fff;
            border-color: var(--accent);
          }
          table {
            width: 100%;
            border-collapse: collapse;
            font-size: 14px;
          }
          th,
          td {
            text-align: left;
            padding: 6px 8px;
            border-bottom: 1px solid var(--line);
            vertical-align: top;
          }
          th {
            color: var(--muted);
            font-weight: 500;
          }
          .table-wrap {
            overflow-x: auto;
          }
          .flash {
            padding: 10px 14px;
            border-radius: 8px;
            background: var(--card);
            margin: 16px 0;
          }
          .flash.error {
            border-left: 4px solid var(--bad);
          }
          .flash.done {
            border-left: 4px solid var(--ok);
          }
          article.review h1 {
            font-size: 28px;
          }
          article.review h2 {
            margin-top: 32px;
          }
          article.review table {
            font-size: 15px;
            display: block;
            overflow-x: auto;
          }
          article.review blockquote {
            margin: 0;
            padding-left: 14px;
            border-left: 3px solid var(--line);
            color: var(--muted);
          }
        </style>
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
