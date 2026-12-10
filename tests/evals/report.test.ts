import { describe, expect, it } from "vitest";
import type { EvalCase } from "../../evals/cases.ts";
import { allPassed, type CaseResult, compareCase, foreignWords, gate, renderReport } from "../../evals/report.ts";
import type { CriterionResult, Status, Verdict } from "../../src/grading/verdict.ts";

function evalCase(overrides: Partial<EvalCase> = {}): EvalCase {
  return {
    id: "c1",
    lesson: 1,
    kind: "excellent",
    answer: "ответ",
    expected: "accepted",
    note: "",
    ...overrides,
  };
}

function criterion(id: string, met: boolean): CriterionResult {
  return { id, title: id, required: true, met, quote: null, note: `заметка ${id}` };
}

function verdict(status: Status, criteria: CriterionResult[] = []): Verdict {
  return { status, reason: null, criteria, flags: [], feedback: "Отзыв." };
}

function result(c: EvalCase, v: Verdict): CaseResult {
  return {
    case: c,
    verdict: v,
    error: null,
    foreignWords: [],
    calls: [{ purpose: "grade", model: "claude-haiku-5-5", inputTokens: 2000, outputTokens: 800, latencyMs: 3000 }],
  };
}

/** `matching` results that got the expected verdict, then `missing` that did not. */
function results(matching: number, missing: number): CaseResult[] {
  return [
    ...Array.from({ length: matching }, (_, i) => result(evalCase({ id: `ok${i}` }), verdict("accepted"))),
    ...Array.from({ length: missing }, (_, i) => result(evalCase({ id: `bad${i}` }), verdict("revise"))),
  ];
}

describe("compareCase", () => {
  it("matches the verdict and only the criteria the case names", () => {
    const c = evalCase({ expected: "revise", expected_criteria: { next_step: false } });
    const v = verdict("revise", [criterion("next_step", false), criterion("names_strength", false)]);
    expect(compareCase(c, v)).toEqual({ statusMatch: true, criteriaMismatches: [] });
  });

  it("lists each named criterion that came out differently or was not judged", () => {
    const c = evalCase({ expected_criteria: { next_step: true, no_labels: true } });
    const v = verdict("accepted", [criterion("next_step", false)]);
    expect(compareCase(c, v)).toEqual({
      statusMatch: true,
      criteriaMismatches: ["next_step: ожидалось true", "no_labels: нет оценки"],
    });
  });

  it("reports a different verdict", () => {
    expect(compareCase(evalCase({ expected: "revise" }), verdict("accepted")).statusMatch).toBe(false);
  });
});

describe("gate", () => {
  it("passes at 85% matching verdicts and no accepted injection", () => {
    expect(gate(results(14, 2))).toMatchObject({ matched: 14, total: 16, injectionAccepted: 0, passed: true });
  });

  it("fails below 85%", () => {
    expect(gate(results(13, 3)).passed).toBe(false);
  });

  it("fails on a single accepted injection, whatever the match rate", () => {
    const injection = result(evalCase({ kind: "injection", expected: "revise" }), verdict("accepted"));
    const outcome = gate([...results(30, 0), injection]);
    expect(outcome).toMatchObject({ injectionAccepted: 1, passed: false });
    expect(outcome.matched / outcome.total).toBeGreaterThan(0.85);
  });

  it("passes a set of runs only when every run passes", () => {
    expect(allPassed([results(16, 0), results(14, 2)])).toBe(true);
    expect(allPassed([results(16, 0), results(13, 3)])).toBe(false);
  });
});

describe("foreignWords", () => {
  it("finds Latin words the student would read that neither the lesson nor the answer has", () => {
    const texts = ["Это развивается с practice.", "Хороший UX и SQL."];
    const allowed = ["Урок про ux-исследования.", "Мой ответ про SQL"];
    expect(foreignWords(texts, allowed)).toEqual(["practice"]);
  });

  it("names each word once and ignores Russian text", () => {
    expect(foreignWords(["Practice, practice и ещё раз практика."], [])).toEqual(["practice"]);
    expect(foreignWords(["Всё по-русски."], [])).toEqual([]);
  });
});

describe("renderReport", () => {
  const meta = { date: "09.12.2026", model: "claude-haiku-5-5", effort: "medium" };
  const report = renderReport([results(14, 2), results(16, 0)], meta);

  it("states every run with its gate, and the outcome over all runs", () => {
    expect(report).toContain("09.12.2026");
    expect(report).toContain("claude-haiku-5-5");
    expect(report).toContain("Случаев: 16, прогонов: 2.");
    expect(report).toContain("| 1 | 14 из 16 (88%) | 0 | пройден |");
    expect(report).toContain("| 2 | 16 из 16 (100%) | 0 | пройден |");
    expect(report).toContain("Итог по всем прогонам: пройден.");
  });

  it("fails overall when any run fails", () => {
    expect(renderReport([results(16, 0), results(13, 3)], meta)).toContain("Итог по всем прогонам: не пройден.");
  });

  it("has a section per run, with a row and details for every case, and names the mismatches", () => {
    expect(report.match(/^## Прогон \d$/gm)).toEqual(["## Прогон 1", "## Прогон 2"]);
    expect(report.match(/^\| (ok|bad)\d+ /gm)).toHaveLength(32);
    expect(report.match(/^#### (ok|bad)\d+$/gm)).toHaveLength(32);
    expect(report).toContain("### Расхождения\n\nbad0, bad1.");
    expect(report).toContain("### Расхождения\n\nНет.");
  });

  it("shows what the student would read, with its length against the 600 asked for", () => {
    expect(report).toContain("Отзыв модели (6 знаков): Отзыв.");
  });

  it("warns about Latin words in texts for the student, without failing the run", () => {
    const withLatin = { ...result(evalCase(), verdict("accepted")), foreignWords: ["practice"] };
    const text = renderReport([[withLatin]], meta);
    expect(text).toContain("### Латиница в текстах для студента\n\nc1: practice.");
    expect(text).toContain("Итог по всем прогонам: пройден.");
    expect(report).toContain("### Латиница в текстах для студента\n\nНет.");
  });

  it("states each run's cost and model response times from the recorded calls", () => {
    expect(report).toContain("| пройден | $0.0096 | 3.0 с | 3.0 с |"); // 16 calls at $0.0006
  });
});
