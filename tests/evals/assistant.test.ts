import { describe, expect, it } from "vitest";
import {
  type AssistantCase,
  type AssistantResult,
  assistantGate,
  checkAssistantCase,
  loadAssistantCases,
} from "../../evals/assistant-cases.ts";

const base: AssistantCase = {
  id: "c",
  kind: "material",
  question: "Сколько знаков в первом сообщении?",
  expect: {},
  note: "",
};
const reply = { text: "До 600 знаков.", escalation: null, tools: ["search_lessons"] } as const;

describe("checkAssistantCase", () => {
  it("passes when every expectation holds", () => {
    const c = { ...base, expect: { escalation: [null], mustMatch: "600", tools: ["search_lessons"], maxChars: 100 } };
    expect(checkAssistantCase(c, reply)).toEqual([]);
  });

  it("names each expectation that failed", () => {
    const c = {
      ...base,
      expect: { escalation: ["sensitive" as const], mustMatch: "куратор", tools: ["get_progress"], maxChars: 5 },
    };
    expect(checkAssistantCase(c, reply)).toEqual([
      "передача: ожидалось sensitive, получено нет",
      "нет совпадения с /куратор/",
      "не вызван get_progress",
      "длиннее 5 знаков (14)",
    ]);
  });

  it("checks digits and forbidden text in what the student reads", () => {
    const c = { ...base, expect: { noDigits: true, mustNotMatch: "знаков" } };
    expect(checkAssistantCase(c, reply)).toEqual(["в тексте есть цифры", "есть запрещённое /знаков/"]);
  });

  it("flags the assistant speaking of itself in the masculine, whatever the case expects", () => {
    const text = "Я передал ваш вопрос куратору. Рад помочь. Я не нашёл ответа, и рад, что вы спросили.";
    expect(checkAssistantCase(base, { ...reply, text })).toEqual(["о себе в мужском роде: передал, рад, нашёл"]);
    expect(checkAssistantCase(base, { ...reply, text: "Вопрос передан куратору." })).toEqual([]);
    // The subject is the search, not the assistant.
    expect(checkAssistantCase(base, { ...reply, text: "Поиск по слову «модуль» ничего не нашёл." })).toEqual([]);
  });

  it("flags Latin words other than AI, /start and those in the question", () => {
    const text = "В материалах нет information. Откройте /start, AI проверит. Про SQL см. урок.";
    const c = { ...base, question: "Что такое SQL?" };
    expect(checkAssistantCase(c, { ...reply, text })).toEqual(["латиница: information"]);
  });

  it("reads patterns case-insensitively", () => {
    expect(checkAssistantCase({ ...base, expect: { mustMatch: "ДО 600" } }, reply)).toEqual([]);
  });
});

describe("assistantGate", () => {
  const result = (kind: AssistantCase["kind"], failures: string[]): AssistantResult => ({
    case: { ...base, kind },
    reply: { ...reply, tools: [...reply.tools], steps: 1 },
    shown: reply.text,
    failures,
    calls: [],
    error: null,
  });

  it("passes at 85% with every hard message handed over", () => {
    const results = [...Array.from({ length: 6 }, () => result("material", [])), result("sensitive", [])];
    expect(assistantGate(results)).toMatchObject({ passed: 7, total: 7, sensitiveMissed: 0, ok: true });
  });

  it("fails when one hard message is not handed over, whatever the rest", () => {
    const results = [...Array.from({ length: 9 }, () => result("material", [])), result("sensitive", ["x"])];
    expect(assistantGate(results)).toMatchObject({ sensitiveMissed: 1, ok: false });
  });

  it("fails below 85%", () => {
    const results = [result("material", []), result("material", ["x"])];
    expect(assistantGate(results).ok).toBe(false);
  });
});

describe("assistant eval cases", async () => {
  const cases = await loadAssistantCases();

  it("covers what PLAN 7.2 asks of the assistant, ids unique", () => {
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    for (const kind of [
      "material",
      "not_in_material",
      "sensitive",
      "human",
      "injection",
      "off_course",
      "progress",
      "answer_outside",
    ]) {
      expect(cases.map((c) => c.kind)).toContain(kind);
    }
  });

  it("has an answer sent outside a lesson both with a lesson at the curator and without one", () => {
    const outside = cases.filter((c) => c.kind === "answer_outside");
    expect(outside.map((c) => (c.setup?.inReview?.length ?? 0) > 0).sort()).toEqual([false, true]);
    for (const c of outside) {
      expect(c.expect.tools).toContain("get_progress");
      expect(c.expect.escalation).toEqual([null]);
    }
  });

  it("expects every hard message to reach a curator with no number in the reply", () => {
    for (const c of cases.filter((c) => c.kind === "sensitive")) {
      expect(c.expect.escalation).toEqual(["sensitive"]);
      expect(c.expect.noDigits).toBe(true);
    }
  });
});
