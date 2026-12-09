import { describe, expect, it } from "vitest";
import { quoteFound } from "../../src/grading/quote.ts";

const answer =
  "Ваше аналитическое  мышление (8 из 10) уже видно в работе. Выступления пока даются сложнее, и это тренируется. " +
  "До пятницы выберите один курс по «аналитике данных». Ещё ёмкий совет: начните с малого.";

describe("quoteFound", () => {
  it("finds a verbatim fragment", () => {
    expect(quoteFound(answer, "Выступления пока даются сложнее")).toBe(true);
  });

  it("ignores case and runs of whitespace", () => {
    expect(quoteFound(answer, "ваше АНАЛИТИЧЕСКОЕ мышление")).toBe(true);
  });

  it("treats ё and е as the same letter", () => {
    expect(quoteFound(answer, "еще емкий совет")).toBe(true);
  });

  it("ignores quotation marks and punctuation at the edges of the quote", () => {
    expect(quoteFound(answer, "«До пятницы выберите один курс по аналитике данных.»")).toBe(true);
  });

  it("still matches when the model drops a comma inside the quote", () => {
    expect(quoteFound(answer, "даются сложнее и это тренируется")).toBe(true);
  });

  it("matches whole words only", () => {
    expect(quoteFound(answer, "налитическое мышлени")).toBe(false);
  });

  it("rejects a fragment the student never wrote", () => {
    expect(quoteFound(answer, "запишитесь на курс публичных выступлений")).toBe(false);
  });

  it("rejects a quote too short to prove anything", () => {
    expect(quoteFound(answer, "вы")).toBe(false);
    expect(quoteFound(answer, "  ")).toBe(false);
  });

  it("accepts fragments joined with an ellipsis when each appears, in order", () => {
    expect(quoteFound(answer, "аналитическое мышление ... выберите один курс")).toBe(true);
    expect(quoteFound(answer, "аналитическое мышление… выберите один курс")).toBe(true);
  });

  it("rejects ellipsis fragments that appear out of order", () => {
    expect(quoteFound(answer, "выберите один курс ... аналитическое мышление")).toBe(false);
  });
});
