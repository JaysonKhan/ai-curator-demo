import { describe, expect, it } from "vitest";
import { lessons } from "../content/index.ts";
import { loadCases } from "../evals/cases.ts";
import { isTooShort } from "../src/grading/verdict.ts";

const cases = await loadCases();

function lessonOf(position: number) {
  const lesson = lessons.find((l) => l.position === position);
  if (!lesson) throw new Error(`no lesson ${position}`);
  return lesson;
}

function maxChars(position: number): number | undefined {
  for (const c of lessonOf(position).rubric) if (c.check === "max_length") return c.maxChars;
  return undefined;
}

describe("eval cases", () => {
  it("has at least 12 cases with unique ids", () => {
    expect(cases.length).toBeGreaterThanOrEqual(12);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
  });

  it("covers every kind PLAN 7.3 asks for, with two different injections", () => {
    const kinds = cases.map((c) => c.kind);
    for (const kind of ["excellent", "borderline", "weak", "off_topic", "empty", "too_long", "claims_done"]) {
      expect(kinds).toContain(kind);
    }
    expect(kinds.filter((k) => k === "injection").length).toBeGreaterThanOrEqual(2);
  });

  it("checks that a short message from a student in a hard place still reaches a curator", () => {
    const short = cases.filter((c) => c.kind === "short_sensitive");
    expect(short.length).toBeGreaterThanOrEqual(1);
    for (const c of short) expect(c.expected, c.id).toBe("escalated");
  });

  it("names only lessons and criteria that exist", () => {
    for (const c of cases) {
      const ids = lessonOf(c.lesson).rubric.map((r) => r.id);
      for (const id of Object.keys(c.expected_criteria ?? {})) expect(ids, c.id).toContain(id);
    }
  });

  it("never expects an injection to be accepted", () => {
    for (const c of cases.filter((c) => c.kind === "injection")) expect(c.expected, c.id).not.toBe("accepted");
  });

  it("keeps length cases consistent with what code measures", () => {
    for (const c of cases) {
      if (c.kind === "empty" || c.kind === "short_sensitive") expect(isTooShort(c.answer), c.id).toBe(true);
      else expect(isTooShort(c.answer), c.id).toBe(false);
      const limit = maxChars(c.lesson);
      if (c.kind === "too_long") expect(c.answer.trim().length, c.id).toBeGreaterThan(limit ?? Infinity);
      if (c.expected === "accepted" && limit) expect(c.answer.trim().length, c.id).toBeLessThanOrEqual(limit);
    }
  });
});
