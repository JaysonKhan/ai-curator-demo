import { raw } from "hono/html";
import { marked } from "marked";
import { layout } from "./layout.ts";

/**
 * The written analysis (PLAN 11, stage 8) as a page. The Markdown is ours, from private/, not anyone's input, so its
 * HTML is trusted as is.
 */
export function reviewPage(markdown: string) {
  const title = markdown.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? "Разбор продукта";
  return layout(title, raw(`<article class="review">${marked.parse(markdown, { async: false })}</article>`));
}
