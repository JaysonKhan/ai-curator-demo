import { html } from "hono/html";
import { queueReasonLabel } from "../bot/texts.ts";
import { allowedActions, type Metrics, type QueueItem, type SubmissionRow } from "../db/curator.ts";
import { formatTime, layout } from "./layout.ts";

// The curator panel (PLAN 9), in Russian like everything a reviewer reads. All values pass through hono's `html`
// tag, which escapes them: answers and model text are untrusted.

const STATUS: Record<string, string> = {
  accepted: "зачтено AI",
  revise: "на доработку (AI)",
  escalated: "у куратора",
  curator_accepted: "зачтено куратором",
  curator_returned: "возвращено куратором",
};

const FLASH: Record<string, string> = {
  accept: "Ответ зачтён, студент получил сообщение в боте.",
  return: "Ответ возвращён, студент получил комментарий в боте.",
  reply: "Ответ отправлен студенту в бот.",
  comment_required: "Нужен комментарий: студент прочитает его в боте.",
  not_allowed: "Это действие для этого пункта недоступно.",
  gone: "Этот пункт уже закрыт.",
  send_failed: "Решение сохранено, но сообщение студенту не ушло. Напишите ему сами.",
};

/** The model's feedback reached the student only when the verdict showed it (see verdictMessage). */
const FEEDBACK_SHOWN = new Set<string | null>([null, "stuck", "sensitive"]);

const percent = (part: number, whole: number) => (whole === 0 ? "" : ` (${Math.round((part / whole) * 100)}%)`);
const seconds = (s: number | null) => (s === null ? "нет данных" : `${s.toFixed(1)} с`);

function metricCards(m: Metrics) {
  const reasons = m.escalatedByReason.map((r) => `${queueReasonLabel(r.reason)}: ${r.n}`).join(", ");
  return html`<div class="cards">
    <div class="card"><small>Всего ответов</small><b>${m.answers}</b></div>
    <div class="card">
      <small>Закрыто AI без куратора</small><b>${m.autoClosed}${percent(m.autoClosed, m.answers)}</b>
      <small>зачтено или возвращено на доработку</small>
    </div>
    <div class="card">
      <small>Передано куратору</small><b>${m.escalated}${percent(m.escalated, m.answers)}</b>
      <small>${reasons || "пока нет"}</small>
    </div>
    <div class="card">
      <small>Медиана до ответа AI</small><b>${seconds(m.medianAiSeconds)}</b>
      <small>от сообщения студента до отзыва</small>
    </div>
    <div class="card">
      <small>Средняя стоимость проверки</small>
      <b>${m.avgCostPerCheckUsd === null ? "нет данных" : `$${m.avgCostPerCheckUsd.toFixed(4)}`}</b>
      <small>среднее по вызовам модели (${m.gradeCalls})</small>
    </div>
    <div class="card">
      <small>Сэкономлено времени куратора</small><b>${m.savedMinutes} мин</b>
      <small>${m.autoClosed} × ${m.minutesPerReview} мин на проверку (допущение, заменить реальной цифрой)</small>
    </div>
    <div class="card">
      <small>Студентов</small><b>${m.students}</b> <small>без активности больше 3 дней: ${m.inactiveStudents}</small>
    </div>
    <div class="card">
      <small>Напоминаний отправлено</small><b>${m.nudgesSent}</b>
      <small>вернулись с ответом в течение 48 часов: ${m.nudgesReturned}</small>
    </div>
  </div>`;
}

function aiOpinion(item: QueueItem) {
  const ai = item.ai_result;
  if (!ai) return "";
  const criteria = ai.criteria.map(
    (c) =>
      html`<li class="${c.met ? "met" : "unmet"}">
        ${c.met ? "✓" : "✗"}
        ${c.title}${c.required ? "" : " (по желанию)"}${
          c.note ? html`<span class="muted">: ${c.note}</span>` : ""
        }${c.quote ? html`<br /><span class="muted">цитата: «${c.quote}»</span>` : ""}
      </li>`,
  );
  const shown = FEEDBACK_SHOWN.has(ai.reason);
  return html`<details open>
    <summary>Мнение AI${ai.flags.length ? `, флаги: ${ai.flags.join(", ")}` : ""}</summary>
    ${
      criteria.length
        ? html`<ul class="criteria">
            ${criteria}
          </ul>`
        : ""
    }
    ${
      ai.feedback
        ? html`<p><b>Отзыв модели</b>${shown ? "" : " (студенту не показан)"}:</p>
            <pre>${ai.feedback}</pre>`
        : ""
    }
    ${ai.error ? html`<p class="muted">Ошибка модели: ${ai.error}</p>` : ""}
  </details>`;
}

function queueItem(item: QueueItem, token: string) {
  const base = `/c/${token}/queue/${item.id}`;
  const actions = allowedActions(item);
  const urgent = item.reason === "sensitive";
  const where =
    item.kind === "question" ? "вопрос вне урока" : `урок «${item.lesson_title ?? ""}», попытка ${item.attempt ?? ""}`;
  const buttons = actions.map((action) =>
    action === "accept"
      ? html`<button class="primary" formaction="${base}/accept">Принять</button>`
      : action === "return"
        ? html`<button formaction="${base}/return">Вернуть с комментарием</button>`
        : html`<button class="primary" formaction="${base}/reply">Ответить</button>`,
  );
  const placeholder = actions.includes("accept")
    ? "Комментарий для студента. При возврате обязателен, при зачёте по желанию."
    : "Ответ студенту. Он придёт в бот от имени куратора.";
  return html`<article class="item" id="q${item.id}">
    <header>
      <b>${item.student_name}</b> · ${where} · ${formatTime(item.created_at)} ·
      <span class="tag${urgent ? " urgent" : ""}">${queueReasonLabel(item.reason)}</span>
    </header>
    <pre>${item.answer_text ?? item.question_text ?? ""}</pre>
    ${aiOpinion(item)}
    <form method="post">
      <textarea name="comment" placeholder="${placeholder}"></textarea>
      ${buttons}
    </form>
  </article>`;
}

function submissionsTable(rows: SubmissionRow[]) {
  if (rows.length === 0) return html`<p class="muted">Ответов пока нет.</p>`;
  return html`<div class="table-wrap">
    <table>
      <tr>
        <th>Когда</th>
        <th>Студент</th>
        <th>Урок</th>
        <th>Попытка</th>
        <th>Статус</th>
        <th>Причина</th>
        <th>Закрыл</th>
        <th>До ответа AI</th>
      </tr>
      ${rows.map(
        (r) =>
          html`<tr>
            <td>${formatTime(r.created_at)}</td>
            <td>${r.student_name}</td>
            <td>${r.lesson_position}. ${r.lesson_title}</td>
            <td>${r.attempt}</td>
            <td>${STATUS[r.status] ?? r.status}</td>
            <td>${r.reason ? queueReasonLabel(r.reason) : ""}</td>
            <td>${r.resolved_by === "ai" ? "AI" : r.resolved_by === "curator" ? "куратор" : ""}</td>
            <td>${seconds(r.ai_seconds)}</td>
          </tr>`,
      )}
    </table>
  </div>`;
}

export function panelPage(input: {
  token: string;
  metrics: Metrics;
  queue: QueueItem[];
  submissions: SubmissionRow[];
  flash: { kind: "done" | "error"; key: string } | null;
}) {
  const { flash } = input;
  const flashText = flash ? FLASH[flash.key] : undefined;
  return layout(
    "Панель куратора · AI-куратор (демо)",
    html`<h1>Панель куратора</h1>
      <p class="lead">Демо для тестового задания. Все цифры считаются из базы бота, кроме отмеченного допущения.</p>
      ${flashText ? html`<div class="flash ${flash?.kind}">${flashText}</div>` : ""}
      <h2>Показатели</h2>
      ${metricCards(input.metrics)}
      <h2 id="queue">Очередь (${input.queue.length})</h2>
      ${input.queue.length === 0 ? html`<p class="muted">Очередь пуста.</p>` : input.queue.map((q) => queueItem(q, input.token))}
      <h2>Последние ответы</h2>
      ${submissionsTable(input.submissions)}`,
  );
}
