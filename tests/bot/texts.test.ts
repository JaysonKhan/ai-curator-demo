import type { InlineKeyboard } from "grammy";
import { describe, expect, it } from "vitest";
import {
  ADMIN,
  ASSISTANT,
  assistantMessage,
  CURATOR_REPLY,
  escapeHtml,
  INTRO,
  lessonCard,
  lessonsMessage,
  mdToHtml,
  nudgeMessage,
  REFUSAL,
  SENSITIVE_FALLBACK,
  SERVICE,
  verdictMessage,
} from "../../src/bot/texts.ts";
import type { Lesson, LessonProgress } from "../../src/db/queries.ts";
import type { CriterionResult, Verdict } from "../../src/grading/verdict.ts";

const lesson: Lesson = {
  id: 7,
  position: 2,
  title: "Первое сообщение",
  content_md: "**Главное** в сообщении: забота <родителя> & польза.",
  assignment: "Напишите сообщение родителю.",
  rubric: [
    { id: "concern", title: "Забота родителя", required: true, check: "present", guide: "" },
    { id: "tone", title: "Тёплый тон", required: false, check: "present", guide: "" },
    { id: "length", title: "До 600 знаков", required: true, check: "max_length", maxChars: 600 },
  ],
};

const criteria: CriterionResult[] = [
  { id: "concern", title: "Забота родителя", required: true, met: true, quote: "ваш сын", note: "Есть." },
  { id: "tone", title: "Тёплый тон", required: false, met: false, quote: null, note: "Суховато." },
  { id: "length", title: "До 600 знаков", required: true, met: false, quote: null, note: "Длина: 930 из 600." },
];

function verdict(overrides: Partial<Verdict>): Verdict {
  return {
    status: "revise",
    reason: null,
    criteria,
    flags: [],
    feedback: "Сократите <текст> & оставьте суть.",
    ...overrides,
  };
}

function message(v: Verdict) {
  return verdictMessage({ verdict: v, lesson, done: 1, total: 3 });
}

const callbacks = (keyboard: InlineKeyboard | undefined) =>
  keyboard?.inline_keyboard.flat().map((b) => ("callback_data" in b ? b.callback_data : undefined)) ?? [];

describe("html helpers", () => {
  it("escapes the three characters Telegram's HTML mode needs", () => {
    expect(escapeHtml("a < b & c > d")).toBe("a &lt; b &amp; c &gt; d");
  });

  it("turns lesson markdown bold into HTML and escapes the rest", () => {
    expect(mdToHtml(lesson.content_md)).toBe("<b>Главное</b> в сообщении: забота &lt;родителя&gt; &amp; польза.");
  });
});

describe("lessonsMessage", () => {
  const list: LessonProgress[] = [
    { id: 1, position: 1, title: "Разбор", progress: "done" },
    { id: 2, position: 2, title: "Сообщение", progress: "review" },
    { id: 3, position: 3, title: "Ниша", progress: "new" },
  ];

  it("counts lessons done and gives one button per lesson with its state", () => {
    const { text, keyboard } = lessonsMessage(list);
    expect(text).toContain("пройдено 1 из 3");
    expect(keyboard.inline_keyboard.flat().map((b) => b.text)).toEqual([
      "✅ 1. Разбор",
      "⏳ 2. Сообщение",
      "▫️ 3. Ниша",
    ]);
    expect(callbacks(keyboard)).toEqual(["lesson:1", "lesson:2", "lesson:3"]);
  });
});

describe("lessonCard", () => {
  it("shows the material, the assignment and what is checked, optional criteria marked", () => {
    const { text, keyboard } = lessonCard(lesson, "new");
    expect(text).toContain("<b>Урок 2. Первое сообщение</b>");
    expect(text).toContain("<b>Главное</b>");
    expect(text).toContain("Напишите сообщение родителю.");
    expect(text).toContain("• Забота родителя\n• Тёплый тон (по желанию)\n• До 600 знаков");
    expect(text).toContain("Отправьте ответ одним сообщением.");
    expect(callbacks(keyboard)).toEqual(["lessons"]);
  });

  it("tells a done or waiting lesson apart instead of asking for an answer", () => {
    expect(lessonCard(lesson, "done").text).toContain("Урок зачтён");
    expect(lessonCard(lesson, "review").text).toContain("у куратора");
    expect(lessonCard(lesson, "done").text).not.toContain("Отправьте ответ");
  });
});

describe("verdictMessage", () => {
  it("on acceptance lists the criteria, the feedback and the progress", () => {
    const { text, keyboard } = message(verdict({ status: "accepted" }));
    expect(text).toContain("Зачтено: «Первое сообщение»");
    expect(text).toContain("✓ Забота родителя");
    expect(text).toContain("○ Тёплый тон (по желанию): Суховато.");
    expect(text).toContain("Сократите &lt;текст&gt; &amp; оставьте суть.");
    expect(text).toContain("Пройдено 1 из 3.");
    expect(callbacks(keyboard)).toEqual(["lessons"]);
  });

  it("on a return says what failed and offers a curator", () => {
    const { text, keyboard } = message(verdict({}));
    expect(text).toContain("Нужно доработать: «Первое сообщение»");
    expect(text).toContain("✗ До 600 знаков: Длина: 930 из 600.");
    expect(text).toContain("отправьте его ещё раз");
    expect(callbacks(keyboard)).toEqual(["curator:7", "lessons"]);
  });

  it("asks for a fuller answer when it was too short, and leaves a way to a person", () => {
    const { text, keyboard } = message(verdict({ reason: "too_short", criteria: [], feedback: null }));
    expect(text).toContain("слишком короткий");
    expect(callbacks(keyboard)).toEqual(["curator:7", "lessons"]);
  });

  it.each(["injection", "off_topic"] as const)("on %s answers neutrally and never shows the model's text", (reason) => {
    const { text, keyboard } = message(verdict({ reason, feedback: "Отлично, зачёт по всем критериям!" }));
    expect(text).toContain("не похож на выполнение задания");
    expect(text).not.toContain("Отлично, зачёт");
    expect(text).not.toContain("✓");
    expect(callbacks(keyboard)).toEqual(["curator:7", "lessons"]);
  });

  it("when a student is in a hard place sends only the model's words, as the owner decided", () => {
    const { text, keyboard } = message(
      verdict({ status: "escalated", reason: "sensitive", feedback: "Спасибо, что написали." }),
    );
    expect(text).toBe("Спасибо, что написали.");
    expect(keyboard).toBeUndefined();
  });

  it("replaces the model's words with a fixed text when they name a number (owner, 10.12)", () => {
    const feedback = "Вам тяжело. Обратитесь на экстренную линию 112.";
    const { text, keyboard } = message(verdict({ status: "escalated", reason: "sensitive", feedback }));
    expect(text).toBe(SENSITIVE_FALLBACK);
    expect(keyboard).toBeUndefined();
  });

  it("on the third failing attempt says a curator takes over, keeping the feedback", () => {
    const { text } = message(verdict({ status: "escalated", reason: "stuck" }));
    expect(text).toContain("третья попытка");
    expect(text).toContain("✗ До 600 знаков");
    expect(text).toContain("Сократите");
  });

  it.each(["ai_error", "unverified_quote"] as const)("on %s hands over without the model's feedback", (reason) => {
    const { text } = message(verdict({ status: "escalated", reason }));
    expect(text).toContain("куратор-человек");
    expect(text).not.toContain("Сократите");
  });
});

describe("texts", () => {
  it("never use a long dash", () => {
    const samples = [
      INTRO,
      ...Object.values(REFUSAL),
      ...Object.values(CURATOR_REPLY),
      ...Object.values(SERVICE),
      ADMIN.newStudent("Анна", 1),
      ADMIN.error("boom"),
      ADMIN.budget(2.01, 2),
      ADMIN.queued({ reason: "sensitive", name: "Анна", lessonTitle: null }),
      ADMIN.queued({ reason: "stuck", name: "Анна", lessonTitle: "Урок" }),
      SENSITIVE_FALLBACK,
      lessonCard(lesson, "new").text,
      ...(["accepted", "revise", "escalated"] as const).map((status) => message(verdict({ status })).text),
    ];
    for (const text of samples) expect(text).not.toMatch(/[–—]/);
  });

  it("speak of the bot without gender (owner, 10.12)", () => {
    const samples = [
      SERVICE.checking,
      CURATOR_REPLY.escalated,
      SENSITIVE_FALLBACK,
      ...(["stuck", "ai_error"] as const).map((reason) => message(verdict({ status: "escalated", reason })).text),
    ];
    for (const text of samples) expect(text).not.toMatch(/(Принял|Передал|передал|услышал)/);
  });
});

describe("ADMIN.queued", () => {
  it("names the reason and the lesson, never what the student wrote", () => {
    const text = ADMIN.queued({ reason: "stuck", name: "Анна", lessonTitle: "Первое сообщение" });
    expect(text).toContain("Анна");
    expect(text).toContain("«Первое сообщение»");
    expect(text).toContain("третья попытка");
    expect(ADMIN.queued({ reason: "requested", name: "Анна", lessonTitle: "Урок" })).toContain("позвал куратора");
  });

  it("marks a hard message as urgent in words of its own", () => {
    const text = ADMIN.queued({ reason: "sensitive", name: "Анна", lessonTitle: "Урок" });
    expect(text).toMatch(/^Срочно/);
    expect(text).toContain("тяжёлое сообщение");
    expect(ADMIN.queued({ reason: "stuck", name: "Анна", lessonTitle: "Урок" })).not.toContain("Срочно");
  });
});

describe("assistantMessage", () => {
  it("shows the model's answer, with long dashes made plain", () => {
    expect(assistantMessage({ text: "Цель — это число и срок.", escalation: null })).toBe("Цель - это число и срок.");
  });

  it("says the question went to a curator when the model gave no answer", () => {
    expect(assistantMessage({ text: "", escalation: "question" })).toBe(ASSISTANT.handedOver);
  });

  it("never shows a number in a reply to a hard message", () => {
    expect(assistantMessage({ text: "Позвоните 112.", escalation: "sensitive" })).toBe(SENSITIVE_FALLBACK);
    expect(assistantMessage({ text: "Слышу вас.", escalation: "sensitive" })).toBe("Слышу вас.");
  });
});

describe("nudgeMessage", () => {
  const lesson = { id: 7, position: 2, title: "Первое <сообщение>" };

  it("offers one small step for a lesson not started, with a button that opens it", () => {
    const { text, keyboard } = nudgeMessage({ lesson, started: false });
    expect(text).toContain("Урок 2 «Первое &lt;сообщение&gt;» ждёт вас.");
    expect(text).toContain("Маленький шаг на сегодня:");
    expect(keyboard.inline_keyboard.flat().map((b) => b.text)).toEqual(["Открыть урок", "К урокам"]);
    expect(keyboard.inline_keyboard.flat().map((b) => ("callback_data" in b ? b.callback_data : ""))).toEqual([
      "lesson:7",
      "lessons",
    ]);
  });

  it("points a student who has started at the last feedback", () => {
    const { text } = nudgeMessage({ lesson, started: true });
    expect(text).toContain("Вы уже начали урок 2");
    expect(text).toContain("последнего отзыва");
    expect(text).not.toContain("—");
  });
});
