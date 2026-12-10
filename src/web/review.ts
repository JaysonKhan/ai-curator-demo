import { html, raw } from "hono/html";
import { marked } from "marked";
import { layout } from "./layout.ts";

const reviewStyles = html`<style>
  :root {
    color-scheme: light dark;
    --text: #1d1d1f;
    --muted: #6e6e73;
    --line: #d2d2d7;
    --background: #fff;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --text: #f5f5f7;
      --muted: #a1a1a6;
      --line: #3a3a3c;
      --background: #1c1c1e;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0 auto;
    max-width: 980px;
    padding: 24px 16px 64px;
    font: 16px/1.5 system-ui, sans-serif;
    color: var(--text);
    background: var(--background);
  }
  .review h1 { margin: 0 0 4px; font-size: 28px; }
  .review h2 { margin: 32px 0 12px; font-size: 20px; }
  .review h3 { font-size: 17px; }
  .review table {
    display: block;
    width: 100%;
    overflow-x: auto;
    border-collapse: collapse;
    font-size: 15px;
  }
  .review th, .review td {
    padding: 6px 8px;
    border-bottom: 1px solid var(--line);
    text-align: left;
    vertical-align: top;
  }
  .review th { color: var(--muted); font-weight: 500; }
  .review blockquote {
    margin: 0;
    padding-left: 14px;
    border-left: 3px solid var(--line);
    color: var(--muted);
  }
</style>`;

/**
 * The written analysis (PLAN 11, stage 8) as a page. The Markdown is ours, from private/, not anyone's input, so its
 * HTML is trusted as is. `{{PANEL_URL}}` in it becomes the panel's path, so the panel's secret stays in the
 * environment and out of the file.
 */
export function reviewPage(markdown: string, panelPath: string) {
  const source = markdown.replaceAll("{{PANEL_URL}}", panelPath);
  const title = source.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? "Разбор продукта";
  return layout(
    title,
    raw(`<article class="review">${marked.parse(source, { async: false })}</article>`),
    reviewStyles,
  );
}
