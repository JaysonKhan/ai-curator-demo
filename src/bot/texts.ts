import { InlineKeyboard } from "grammy";
import type { CuratorAction } from "../db/curator.ts";
import type { Lesson, LessonProgress, Progress } from "../db/queries.ts";
import type { CriterionResult, Reason, Verdict } from "../grading/verdict.ts";
import { MAX_ANSWER_CHARS, type Refusal } from "./answer.ts";

// Everything a student reads, in one place for the owner to review. Messages go out in Telegram's HTML mode, so
// any text from a student, a lesson or the model passes through escapeHtml.

export function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/** Lesson material uses only `**bold**` from markdown. */
export function mdToHtml(markdown: string): string {
  return escapeHtml(markdown).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
}

const paragraphs = (...parts: string[]) => parts.filter((part) => part !== "").join("\n\n");

export const INTRO =
  "Здравствуйте! Я AI-куратор: проверяю домашние задания по критериям урока, подсказываю, что доработать, " +
  "и отвечаю на вопросы по урокам. Сложные случаи передаю куратору-человеку.\n" +
  "Это демо для тестового задания: уроки написаны специально для него.";

const ICON: Record<Progress, string> = { done: "✅", review: "⏳", in_progress: "✏️", new: "▫️" };

export const backToLessons = () => new InlineKeyboard().text("К урокам", "lessons");

export function lessonsMessage(list: LessonProgress[]): { text: string; keyboard: InlineKeyboard } {
  const done = list.filter((l) => l.progress === "done").length;
  const keyboard = InlineKeyboard.from(
    list.map((l) => [InlineKeyboard.text(`${ICON[l.progress]} ${l.position}. ${l.title}`, `lesson:${l.id}`)]),
  );
  return {
    text: `Уроки модуля: пройдено ${done} из ${list.length}. Выберите урок или напишите вопрос о курсе.`,
    keyboard,
  };
}

export function lessonCard(lesson: Lesson, progress: Progress): { text: string; keyboard: InlineKeyboard } {
  const checks = lesson.rubric.map((c) => `• ${escapeHtml(c.title)}${c.required ? "" : " (по желанию)"}`).join("\n");
  const footer =
    progress === "done"
      ? "✅ Урок зачтён."
      : progress === "review"
        ? "⏳ Ваш ответ у куратора. Он ответит здесь."
        : "Отправьте ответ одним сообщением.";
  const text = paragraphs(
    `<b>Урок ${lesson.position}. ${escapeHtml(lesson.title)}</b>`,
    mdToHtml(lesson.content_md),
    `<b>Задание</b>\n${escapeHtml(lesson.assignment)}`,
    `<b>Что проверяется</b>\n${checks}`,
    footer,
  );
  return { text, keyboard: backToLessons() };
}

/** A nudge after three days of silence (src/nudges): one small step and a button straight to the lesson. */
export function nudgeMessage(input: { lesson: { id: number; position: number; title: string }; started: boolean }): {
  text: string;
  keyboard: InlineKeyboard;
} {
  const { lesson } = input;
  const title = `«${escapeHtml(lesson.title)}»`;
  const text = input.started
    ? `Вы уже начали урок ${lesson.position} ${title}. Маленький шаг на сегодня: поправьте одно замечание из ` +
      "последнего отзыва и отправьте ответ ещё раз."
    : `Урок ${lesson.position} ${title} ждёт вас. Маленький шаг на сегодня: откройте задание и набросайте первые ` +
      "две фразы ответа, это минут десять.";
  return {
    text,
    keyboard: new InlineKeyboard().text("Открыть урок", `lesson:${lesson.id}`).text("К урокам", "lessons"),
  };
}

function criterionLine(c: CriterionResult): string {
  const title = escapeHtml(c.title);
  const note = c.note.trim() === "" ? "" : `: ${escapeHtml(c.note.trim())}`;
  if (c.met) return `✓ ${title}`;
  return c.required ? `✗ ${title}${note}` : `○ ${title} (по желанию)${note}`;
}

export const SENSITIVE_FALLBACK =
  "Спасибо, что написали. Ваше сообщение передано куратору-человеку, он скоро ответит здесь. " +
  "Если сейчас совсем тяжело, пожалуйста, обратитесь к близким или в экстренные службы.";

/**
 * The model's words to a student in a hard place, unless they hold a digit: a phone number or a service the model
 * named may not exist where the student lives (owner, 10.12), so the fixed text goes instead.
 */
export function sensitiveReply(feedback: string | null): string {
  const text = feedback?.trim() ?? "";
  return text === "" || /\d/.test(text) ? SENSITIVE_FALLBACK : text;
}

export function verdictMessage(input: { verdict: Verdict; lesson: Lesson; done: number; total: number }): {
  text: string;
  keyboard?: InlineKeyboard;
} {
  const { verdict, lesson } = input;
  const title = `«${escapeHtml(lesson.title)}»`;
  const criteria = verdict.criteria.map(criterionLine).join("\n");
  const feedback = verdict.feedback ? escapeHtml(verdict.feedback.trim()) : "";
  const withCurator = new InlineKeyboard().text("Позвать куратора", `curator:${lesson.id}`).text("К урокам", "lessons");

  if (verdict.status === "accepted") {
    const text = paragraphs(
      `✅ <b>Зачтено: ${title}</b>`,
      criteria,
      feedback,
      `Пройдено ${input.done} из ${input.total}.`,
    );
    return { text, keyboard: backToLessons() };
  }

  if (verdict.status === "revise") {
    if (verdict.reason === "too_short") {
      const text = paragraphs(
        "✏️ <b>Ответ слишком короткий</b>",
        `Напишите развёрнутый ответ на задание урока ${title} и отправьте его ещё раз.`,
      );
      return { text, keyboard: withCurator };
    }
    // The model's text is not shown here: an injected answer may have steered it.
    if (verdict.reason === "injection" || verdict.reason === "off_topic") {
      const text = paragraphs(
        "✏️ <b>Ответ не похож на выполнение задания</b>",
        `Перечитайте задание урока ${title} и отправьте ответ ещё раз.`,
      );
      return { text, keyboard: withCurator };
    }
    const text = paragraphs(
      `✏️ <b>Нужно доработать: ${title}</b>`,
      criteria,
      feedback,
      "Исправьте ответ и отправьте его ещё раз одним сообщением.",
    );
    return { text, keyboard: withCurator };
  }

  // Escalated. A student in a hard place gets the model's own words (owner's decision, stage 4), nothing else.
  if (verdict.reason === "sensitive") return { text: escapeHtml(sensitiveReply(verdict.feedback)) };
  const handover = "⏳ <b>Ответ передан куратору</b>";
  if (verdict.reason === "stuck") {
    const text = paragraphs(
      handover,
      `Это уже третья попытка по уроку ${title}, поэтому ответ посмотрит куратор-человек. Он ответит здесь.`,
      criteria,
      feedback,
    );
    return { text, keyboard: backToLessons() };
  }
  // ai_error, unverified_quote: the model's opinion is not trusted, so none of it is shown.
  const text = paragraphs(handover, `Ответ по уроку ${title} проверит куратор-человек. Он ответит здесь.`);
  return { text, keyboard: backToLessons() };
}

export const REFUSAL: Record<Refusal, string> = {
  busy: "Ещё проверяю предыдущий ответ. Подождите немного.",
  no_lesson: "Чтобы отправить ответ, откройте урок.",
  lesson_done: "Этот урок уже зачтён. Выберите следующий.",
  lesson_in_review: "Ваш ответ по этому уроку у куратора. Дождитесь его решения, он ответит здесь.",
  too_long: `Сообщение слишком длинное: до ${MAX_ANSWER_CHARS} знаков.`,
  rate_limited: "Слишком много ответов за час. Попробуйте позже.",
  budget: "Лимит демо на сегодня исчерпан. Попробуйте завтра.",
};

export const CURATOR_REPLY: Record<"escalated" | "already" | "nothing", string> = {
  escalated: "⏳ Ваш ответ передан куратору-человеку. Он ответит здесь.",
  already: "Ваш ответ уже у куратора.",
  nothing: "Куратору передаётся ответ, который вернули на доработку. Сейчас такого ответа нет.",
};

export const SERVICE = {
  checking: "Ответ получен, проверяю по критериям.",
  failed: "Не получилось проверить ответ из-за технической ошибки. Отправьте его ещё раз чуть позже.",
  textOnly: "Пока я понимаю только текст. Отправьте ответ текстовым сообщением.",
  unknownCommand: "Такой команды нет. Список уроков: /start",
};

export const ASSISTANT = {
  handedOver: "Вопрос передан куратору-человеку. Он ответит здесь.",
  failed: "Не получилось ответить из-за технической ошибки. Попробуйте ещё раз чуть позже.",
};

/** The assistant's answer as the student reads it: plain text, sent without parse mode. */
export function assistantMessage(reply: { text: string; escalation: "question" | "sensitive" | null }): string {
  // The prompt forbids long dashes; the model slips now and then, so the student never sees one.
  const text = reply.text.replace(/\s*—\s*/g, " - ");
  if (reply.escalation === "sensitive") return sensitiveReply(text);
  return text === "" ? ASSISTANT.handedOver : text;
}

/** What the student gets when a curator closes their queue item in the panel. */
export function curatorDecisionMessage(decision: {
  action: CuratorAction;
  lesson: { id: number; title: string } | null;
  comment: string | null;
}): { text: string; keyboard: InlineKeyboard } {
  const comment = decision.comment ? `Комментарий куратора: ${escapeHtml(decision.comment)}` : "";
  const { lesson } = decision;
  if (decision.action === "accept" && lesson) {
    const text = paragraphs(`✅ <b>Урок «${escapeHtml(lesson.title)}» зачтён куратором</b>`, comment);
    return { text, keyboard: backToLessons() };
  }
  if (decision.action === "return" && lesson) {
    const text = paragraphs(
      `✏️ <b>Ответ по уроку «${escapeHtml(lesson.title)}» возвращён на доработку</b>`,
      comment,
      "Откройте урок и отправьте исправленный ответ одним сообщением.",
    );
    return {
      text,
      keyboard: new InlineKeyboard().text("Открыть урок", `lesson:${lesson.id}`).text("К урокам", "lessons"),
    };
  }
  return {
    text: paragraphs("<b>Сообщение от куратора</b>", escapeHtml(decision.comment ?? "")),
    keyboard: backToLessons(),
  };
}

/** Why an item is in the curator queue: a verdict's reason, a press of «Позвать куратора», or the assistant's hand-over. */
export type QueueReason = Reason | "requested" | "question";

const QUEUE_REASON: Record<QueueReason, string> = {
  sensitive: "тяжёлое сообщение",
  stuck: "третья попытка без зачёта",
  requested: "студент позвал куратора",
  ai_error: "модель не ответила",
  unverified_quote: "цитата модели не найдена в ответе",
  question: "вопрос, на который бот не ответил",
  too_short: "короткий ответ",
  injection: "попытка повлиять на проверку",
  off_topic: "ответ не по заданию",
};

export function queueReasonLabel(reason: string): string {
  return reason in QUEUE_REASON ? QUEUE_REASON[reason as QueueReason] : reason;
}

/** Plain-text alerts to the owner (ADMIN_TG_ID). */
export const ADMIN = {
  /** Every new queue item. Never with the student's text: that stays in the panel. */
  queued: (item: { reason: QueueReason; name: string; lessonTitle: string | null }) => {
    const where = item.lessonTitle === null ? "вне урока" : `урок «${item.lessonTitle}»`;
    if (item.reason === "sensitive") {
      return `Срочно: тяжёлое сообщение. ${item.name}, ${where}. Ответьте в панели куратора как можно скорее.`;
    }
    return `В очереди куратора: ${item.name}, ${where}. Причина: ${QUEUE_REASON[item.reason]}.`;
  },
  newStudent: (name: string, tgId: number) => `Новый пользователь: ${name} (id ${tgId}).`,
  error: (message: string) => `Ошибка бота: ${message}`,
  budget: (spent: number, budget: number) =>
    `Дневной лимит LLM исчерпан: $${spent.toFixed(2)} из $${budget}. До полуночи по Ташкенту бот не проверяет ответы.`,
};
