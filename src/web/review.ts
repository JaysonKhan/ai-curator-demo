import { raw } from "hono/html";
import { marked } from "marked";
import { layout } from "./layout.ts";

/**
 * The written analysis (PLAN 11, stage 8) as a page. The Markdown is ours, from private/, not anyone's input, so its
 * HTML is trusted as is. `{{PANEL_URL}}` in it becomes the panel's path, so the panel's secret stays in the
 * environment and out of the file.
 */
export function reviewPage(markdown: string, panelPath: string) {
  const source = markdown.replaceAll("{{PANEL_URL}}", panelPath);
  const title = source.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? "Разбор продукта";
  return layout(title, raw(`<article class="review">${marked.parse(source, { async: false })}</article>`));
}
