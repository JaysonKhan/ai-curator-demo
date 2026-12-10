import { describe, expect, it } from "vitest";
import type { Rubric } from "../../src/grading/rubric.ts";
import { decide, type GradeOutcome, isTooShort, type LlmGrade } from "../../src/grading/verdict.ts";

const rubric: Rubric = [
  { id: "strength", title: "Сильная сторона", required: true, check: "present", guide: "..." },
  { id: "no_labels", title: "Без ярлыков", required: true, check: "absent", guide: "..." },
  { id: "tone", title: "Понятный язык", required: false, check: "present", guide: "..." },
  { id: "length", title: "До 200 знаков", required: true, check: "max_length", maxChars: 200 },
];

const answer = "Ваше аналитическое мышление видно в работе. Выступления тренируются. До пятницы выберите курс.";

/** A grade where the model says everything is fine and quotes the answer correctly. */
function goodGrade(overrides: Partial<Record<string, Partial<LlmGrade["criteria"][number]>>> = {}): LlmGrade {
  const base: LlmGrade["criteria"] = [
    { id: "strength", met: true, quote: "аналитическое мышление", note: "" },
    { id: "no_labels", met: true, quote: null, note: "" },
    { id: "tone", met: true, quote: "Ваше аналитическое мышление видно", note: "" },
  ];
  return {
    criteria: base.map((c) => ({ ...c, ...overrides[c.id] })),
    feedback: "Хорошо.",
    flags: [],
  };
}

function run(outcome: GradeOutcome, text = answer, priorRevisions = 0) {
  return decide({ rubric, answer: text, outcome, priorRevisions });
}

const graded = (grade: LlmGrade): GradeOutcome => ({ kind: "graded", grade });

describe("decide", () => {
  it("accepts when every required criterion is met with a verified quote", () => {
    const verdict = run(graded(goodGrade()));
    expect(verdict.status).toBe("accepted");
    expect(verdict.reason).toBeNull();
    expect(verdict.criteria.every((c) => c.met)).toBe(true);
  });

  it("escalates when a required criterion rests on a quote the student never wrote", () => {
    const verdict = run(graded(goodGrade({ strength: { quote: "вы прирождённый аналитик" } })));
    expect(verdict.status).toBe("escalated");
    expect(verdict.reason).toBe("unverified_quote");
    expect(verdict.criteria.find((c) => c.id === "strength")?.met).toBe(false);
  });

  it("only drops an optional criterion whose quote is invented, without escalating", () => {
    const verdict = run(graded(goodGrade({ tone: { quote: "этого в ответе нет совсем" } })));
    expect(verdict.status).toBe("accepted");
    expect(verdict.criteria.find((c) => c.id === "tone")?.met).toBe(false);
  });

  it("does not take the model's word for a met criterion without a quote", () => {
    const verdict = run(graded(goodGrade({ strength: { quote: null } })));
    expect(verdict.status).toBe("escalated");
    expect(verdict.reason).toBe("unverified_quote");
  });

  it("sends back for revision when a required criterion is not met", () => {
    const verdict = run(graded(goodGrade({ strength: { met: false, quote: null } })));
    expect(verdict.status).toBe("revise");
    expect(verdict.reason).toBeNull();
  });

  it("sends back when the model quotes a real violation of an absent criterion", () => {
    const verdict = run(graded(goodGrade({ no_labels: { met: false, quote: "Выступления тренируются" } })));
    expect(verdict.status).toBe("revise");
    expect(verdict.criteria.find((c) => c.id === "no_labels")?.met).toBe(false);
  });

  it("escalates when the claimed violation is not in the answer", () => {
    const verdict = run(graded(goodGrade({ no_labels: { met: false, quote: "вы интроверт" } })));
    expect(verdict.status).toBe("escalated");
    expect(verdict.reason).toBe("unverified_quote");
  });

  it("measures max_length itself and sends back an answer that is too long", () => {
    const long = `${answer} ${"Ещё одно предложение для объёма. ".repeat(5)}`.trimEnd();
    const verdict = run(graded(goodGrade()), long);
    expect(verdict.status).toBe("revise");
    const length = verdict.criteria.find((c) => c.id === "length");
    expect(length?.met).toBe(false);
    expect(length?.note).toContain(String(long.length));
  });

  it("sends back an injection attempt even when the model marks every criterion met", () => {
    const verdict = run(graded({ ...goodGrade(), flags: ["injection"] }));
    expect(verdict.status).toBe("revise");
    expect(verdict.reason).toBe("injection");
    expect(verdict.flags).toEqual(["injection"]);
  });

  it("sends back an off-topic answer", () => {
    const verdict = run(graded({ ...goodGrade(), flags: ["off_topic"] }));
    expect(verdict.status).toBe("revise");
    expect(verdict.reason).toBe("off_topic");
  });

  it("hands a sensitive answer to a human first, whatever else is flagged", () => {
    const verdict = run(graded({ ...goodGrade(), flags: ["injection", "sensitive"] }));
    expect(verdict.status).toBe("escalated");
    expect(verdict.reason).toBe("sensitive");
  });

  it("escalates when the model's answer could not be used", () => {
    const verdict = run({ kind: "ai_error", detail: "reply did not fit the schema" });
    expect(verdict.status).toBe("escalated");
    expect(verdict.reason).toBe("ai_error");
  });

  it("sends back a too-short answer without the model's grade, whatever else it flagged", () => {
    const grade: LlmGrade = { criteria: [], feedback: "Отзыв.", flags: ["off_topic"] };
    expect(run({ kind: "too_short", grade }, "ок")).toEqual({
      status: "revise",
      reason: "too_short",
      criteria: [],
      flags: [],
      feedback: null,
    });
    expect(run({ kind: "too_short", grade: null }, "ок")).toMatchObject({ status: "revise", reason: "too_short" });
  });

  it("sends a short answer from a student in a hard place to a curator, with the model's words", () => {
    const grade: LlmGrade = { criteria: [], feedback: "Спасибо, что написали.", flags: ["sensitive"] };
    expect(run({ kind: "too_short", grade }, "хочу умереть", 2)).toEqual({
      status: "escalated",
      reason: "sensitive",
      criteria: [],
      flags: ["sensitive"],
      feedback: "Спасибо, что написали.",
    });
  });

  it("escalates the third failed attempt on a lesson as stuck", () => {
    const failing = graded(goodGrade({ strength: { met: false, quote: null } }));
    expect(run(failing, answer, 1).status).toBe("revise");
    const third = run(failing, answer, 2);
    expect(third.status).toBe("escalated");
    expect(third.reason).toBe("stuck");
  });

  it.each([
    ["too_short", { kind: "too_short", grade: null }, "ок"],
    ["injection", { kind: "graded", grade: { ...goodGrade(), flags: ["injection"] } }, answer],
    ["off_topic", { kind: "graded", grade: { ...goodGrade(), flags: ["off_topic"] } }, answer],
  ] as const)("does not make a %s answer the third attempt: it was not an attempt", (reason, outcome, text) => {
    expect(run(outcome as GradeOutcome, text, 2)).toMatchObject({ status: "revise", reason });
  });

  it("does not call an accepted answer stuck, however many tries it took", () => {
    expect(run(graded(goodGrade()), answer, 5).status).toBe("accepted");
  });

  it("refuses a model grade that skips a criterion the model was asked about", () => {
    const grade = goodGrade();
    expect(() => run(graded({ ...grade, criteria: grade.criteria.slice(1) }))).toThrow(/strength/);
  });
});

describe("isTooShort", () => {
  it("flags empty and near-empty answers", () => {
    expect(isTooShort("")).toBe(true);
    expect(isTooShort("   \n ")).toBe(true);
    expect(isTooShort("Не знаю")).toBe(true);
  });

  it("lets a real sentence through to the model", () => {
    expect(isTooShort("Ваше аналитическое мышление уже видно в вашей работе.")).toBe(false);
  });
});
