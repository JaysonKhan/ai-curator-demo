import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWebApp } from "../../src/web/app.ts";
import { testDb } from "../helpers/db.ts";

const sql = testDb();
const TOKEN = "review-token-0123456789abcdef";
let dir = "";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "review-"));
  await writeFile(
    join(dir, "review.md"),
    "# Взгляд на продукт\n\nПервый абзац с **главным**.\n\n| Идея | Влияние |\n|---|---|\n| Куратор | высокое |\n",
  );
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
  await sql.end();
});

function app(file = join(dir, "review.md")) {
  return createWebApp({
    sql,
    logger: pino({ level: "silent" }),
    dashboardToken: "panel-token-0123456789abcdef",
    minutesPerReview: 5,
    review: { token: TOKEN, file },
    sendToStudent: async () => {},
  });
}

describe("review page", () => {
  it("links to the panel without the panel's secret written in the file", async () => {
    const file = join(dir, "with-panel.md");
    await writeFile(file, "# Разбор\n\nПанель куратора: [открыть]({{PANEL_URL}}).\n");
    const page = await (await app(file).request(`/r/${TOKEN}`)).text();
    expect(page).toContain('<a href="/c/panel-token-0123456789abcdef">открыть</a>');
    expect(page).not.toContain("{{PANEL_URL}}");
  });

  it("shows the analysis as a page, kept out of search engines", async () => {
    const res = await app().request(`/r/${TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const page = await res.text();
    expect(page).toContain('<meta name="robots" content="noindex, nofollow"');
    expect(page).toContain("<h1>Взгляд на продукт</h1>");
    expect(page).toContain("<strong>главным</strong>");
    expect(page).toContain("<table>");
    expect(page).toContain('<article class="review">');
  });

  it("is not found under any other token", async () => {
    expect((await app().request("/r/wrong-token-0123456789abcdef")).status).toBe(404);
  });

  it("is not found while there is no draft", async () => {
    expect((await app(join(dir, "missing.md")).request(`/r/${TOKEN}`)).status).toBe(404);
  });
});
