import { html } from "hono/html";
import { queueReasonLabel } from "../bot/texts.ts";
import { allowedActions, type Metrics, type QueueItem, type StudentRow, type SubmissionRow } from "../db/curator.ts";
import { formatTime, layout } from "./layout.ts";
import { panelStyles } from "./panel-styles.ts";

// The curator panel (PLAN 9), in Russian like everything a reviewer reads. All values pass through hono's `html`
// tag, which escapes them: answers and model text are untrusted.

const STATUS = new Map([
  ["accepted", { label: "зачтено AI", tone: "positive" }],
  ["revise", { label: "на доработку (AI)", tone: "attention" }],
  ["escalated", { label: "у куратора", tone: "accent" }],
  ["curator_accepted", { label: "зачтено куратором", tone: "positive" }],
  ["curator_returned", { label: "возвращено куратором", tone: "attention" }],
]);

const FLASH: Record<string, string> = {
  accept: "Ответ зачтён, студент получил сообщение в боте.",
  return: "Ответ возвращён, студент получил комментарий в боте.",
  reply: "Ответ отправлен студенту в бот.",
  comment_required: "Нужен комментарий: студент прочитает его в боте.",
  not_allowed: "Это действие для этого пункта недоступно.",
  gone: "Этот пункт уже закрыт.",
  send_failed: "Решение сохранено, но сообщение студенту не ушло. Напишите ему сами.",
  nudge_sent: "Напоминание отправлено, студент получил его в боте.",
  nudge_none:
    "Активность сдвинута, но напоминание не нужно: у студента нет урока, который ждёт ответа, " +
    "или по этому уроку уже было 3 напоминания.",
  nudge_failed: "Напоминание записано, но не доставлено: возможно, студент заблокировал бота.",
  no_student: "Такого студента нет.",
};

const NUDGE_FLASH = new Set(["nudge_sent", "nudge_none", "nudge_failed", "no_student"]);

/** The model's feedback reached the student only when the verdict showed it (see verdictMessage). */
const FEEDBACK_SHOWN = new Set<string | null>([null, "stuck", "sensitive"]);

const seconds = (s: number | null) => (s === null ? "нет данных" : `${s.toFixed(1)} с`);

function percent(part: number, whole: number) {
  return whole === 0 ? "" : html`<span class="metric-share">${Math.round((part / whole) * 100)}%</span>`;
}

function metricCards(m: Metrics) {
  const reasons = m.escalatedByReason.map((r) => `${queueReasonLabel(r.reason)}: ${r.n}`).join(", ");
  return html`<dl class="metrics">
    <div class="metric metric-featured">
      <dt>Всего ответов</dt>
      <dd class="metric-value">${m.answers}</dd>
    </div>
    <div class="metric">
      <dt>Закрыто AI без куратора</dt>
      <dd class="metric-value">${m.autoClosed}${percent(m.autoClosed, m.answers)}</dd>
      <dd class="metric-note">Зачтено или возвращено на доработку</dd>
    </div>
    <div class="metric">
      <dt>Передано куратору</dt>
      <dd class="metric-value">${m.escalated}${percent(m.escalated, m.answers)}</dd>
      <dd class="metric-note">${reasons || "Пока нет"}</dd>
    </div>
    <div class="metric">
      <dt>Медиана до ответа AI</dt>
      <dd class="metric-value${m.medianAiSeconds === null ? " no-data" : ""}">${seconds(m.medianAiSeconds)}</dd>
      <dd class="metric-note">От сообщения студента до отзыва</dd>
    </div>
    <div class="metric">
      <dt>Средняя стоимость проверки</dt>
      <dd class="metric-value${m.avgCostPerCheckUsd === null ? " no-data" : ""}">
        ${m.avgCostPerCheckUsd === null ? "нет данных" : `$${m.avgCostPerCheckUsd.toFixed(4)}`}
      </dd>
      <dd class="metric-note">Вызовов модели: ${m.gradeCalls}</dd>
    </div>
    <div class="metric">
      <dt>Сэкономлено времени куратора</dt>
      <dd class="metric-value">${m.savedMinutes} <span class="metric-unit">мин</span></dd>
      <dd class="metric-note">
        ${m.autoClosed} × ${m.minutesPerReview} мин на проверку (допущение, заменить реальной цифрой)
      </dd>
    </div>
    <div class="metric">
      <dt>Студентов</dt>
      <dd class="metric-value">${m.students}</dd>
      <dd class="metric-note">Без активности больше 3 дней: ${m.inactiveStudents}</dd>
    </div>
    <div class="metric">
      <dt>Напоминаний отправлено</dt>
      <dd class="metric-value">${m.nudgesSent}</dd>
      <dd class="metric-note">Ответили в течение 48 часов: ${m.nudgesReturned}</dd>
    </div>
  </dl>`;
}

function aiOpinion(item: QueueItem) {
  const ai = item.ai_result;
  if (!ai) return "";
  const criteria = ai.criteria.map(
    (c) =>
      html`<li>
        <span class="criterion-mark ${c.met ? "met" : "unmet"}" aria-label="${c.met ? "Выполнено" : "Не выполнено"}" role="img">
          ${c.met ? "✓" : "×"}
        </span>
        <div>
          <strong>${c.title}</strong>${c.required ? "" : " (по желанию)"}
          ${c.note ? html`<span class="criterion-note">${c.note}</span>` : ""}
          ${c.quote ? html`<span class="criterion-note">Цитата: «${c.quote}»</span>` : ""}
        </div>
      </li>`,
  );
  const shown = FEEDBACK_SHOWN.has(ai.reason);
  return html`<details class="ai-opinion" open>
    <summary>Мнение AI</summary>
    ${ai.flags.length ? html`<p class="ai-flags">Флаги: ${ai.flags.join(", ")}</p>` : ""}
    ${
      criteria.length
        ? html`<ul class="criteria">
            ${criteria}
          </ul>`
        : ""
    }
    ${
      ai.feedback
        ? html`<p class="message-label">Отзыв модели${shown ? "" : " (студенту не показан)"}</p>
            <pre class="message-text">${ai.feedback}</pre>`
        : ""
    }
    ${ai.error ? html`<p class="ai-flags">Ошибка модели: ${ai.error}</p>` : ""}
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
  const canGrade = actions.includes("accept");
  return html`<article class="queue-item" id="q${item.id}">
    <header class="queue-item-header">
      <div>
        <h3>${item.student_name}</h3>
        <p class="queue-meta">${where} · <time datetime="${item.created_at.toISOString()}">${formatTime(item.created_at)}</time></p>
      </div>
      <span class="tag ${urgent ? "urgent" : "accent"}">${urgent ? "Срочно: " : ""}${queueReasonLabel(item.reason)}</span>
    </header>
    <div class="queue-context${item.ai_result ? " with-opinion" : ""}">
      <div class="student-message">
        <p class="message-label">${item.kind === "question" ? "Вопрос студента" : "Ответ студента"}</p>
        <pre class="message-text">${item.answer_text ?? item.question_text ?? ""}</pre>
      </div>
      ${aiOpinion(item)}
    </div>
    <form method="post" class="queue-form">
      <label for="comment-${item.id}">${canGrade ? "Комментарий для студента" : "Ответ студенту"}</label>
      <p class="field-hint" id="comment-hint-${item.id}">
        ${canGrade ? "При возврате обязателен, при зачёте по желанию." : "Ответ придёт в бот от имени куратора."}
      </p>
      <textarea id="comment-${item.id}" name="comment" aria-describedby="comment-hint-${item.id}"></textarea>
      <div class="form-actions">${buttons}</div>
    </form>
  </article>`;
}

function submissionsTable(rows: SubmissionRow[]) {
  if (rows.length === 0) return html`<p class="empty">Ответов пока нет.</p>`;
  return html`<p class="table-hint">Прокрутите таблицу по горизонтали, чтобы увидеть остальные столбцы.</p>
  <div class="table-wrap" tabindex="0" role="region" aria-label="Таблица последних ответов">
    <table>
      <thead>
        <tr>
          <th scope="col">Когда</th>
          <th scope="col">Студент</th>
          <th scope="col">Урок</th>
          <th scope="col">Попытка</th>
          <th scope="col">Статус</th>
          <th scope="col">Причина</th>
          <th scope="col">Закрыл</th>
          <th scope="col">До ответа AI</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map((r) => {
          const status = STATUS.get(r.status);
          return html`<tr>
            <td><time datetime="${r.created_at.toISOString()}">${formatTime(r.created_at)}</time></td>
            <th scope="row">${r.student_name}</th>
            <td>${r.lesson_position}. ${r.lesson_title}</td>
            <td class="attempt">${r.attempt}</td>
            <td><span class="tag ${status?.tone ?? ""}">${status?.label ?? r.status}</span></td>
            <td>${r.reason ? queueReasonLabel(r.reason) : ""}</td>
            <td>${r.resolved_by === "ai" ? "AI" : r.resolved_by === "curator" ? "куратор" : ""}</td>
            <td>${seconds(r.ai_seconds)}</td>
          </tr>`;
        })}
      </tbody>
    </table>
  </div>`;
}

function nudgesSection(students: StudentRow[], token: string) {
  const rule = html`<p class="nudge-rule">
    Студенту, который молчит 3 дня и не прошёл урок, бот пишет один маленький следующий шаг: не чаще раза в 3 дня, не
    больше 3 раз по одному уроку, с 10:00 до 20:00 по Ташкенту.
  </p>`;
  if (students.length === 0) return html`${rule}<p class="field-hint">Студентов пока нет.</p>`;
  const options = students.map(
    (s) => html`<option value="${s.id}">${s.name} (активность: ${formatTime(s.last_active_at)})</option>`,
  );
  return html`${rule}
    <form method="post" action="/c/${token}/silence" class="nudge-form" aria-describedby="nudge-hint">
      <div class="nudge-field">
        <label for="nudge-student">Студент</label>
        <select id="nudge-student" name="studentId">
          ${options}
        </select>
      </div>
      <button class="primary">Имитировать 5 дней тишины</button>
    </form>
    <p class="field-hint" id="nudge-hint">
      Для демо: активность студента сдвигается на 5 дней назад, и напоминание может уйти сразу, в любое время суток.
    </p>`;
}

export function panelPage(input: {
  token: string;
  metrics: Metrics;
  queue: QueueItem[];
  submissions: SubmissionRow[];
  students: StudentRow[];
  flash: { kind: "done" | "error"; key: string } | null;
}) {
  const { flash } = input;
  const flashText = flash && Object.hasOwn(FLASH, flash.key) ? FLASH[flash.key] : undefined;
  // The silence button's outcome shows by the button itself: the redirect lands on #nudges, far below the top.
  const flashBox = flashText
    ? html`<div class="flash ${flash?.kind}" role="${flash?.kind === "error" ? "alert" : "status"}">${flashText}</div>`
    : "";
  const nearNudges = flash !== null && NUDGE_FLASH.has(flash.key);
  return layout(
    "Панель куратора · AI-куратор (демо)",
    html`<a class="skip-link" href="#main">К содержанию</a>
      <aside class="sidebar">
        <div class="brand"><span class="brand-mark" aria-hidden="true">AI</span><strong>AI-куратор</strong></div>
        <nav class="panel-nav" aria-label="Разделы панели">
          <a href="#metrics"><span class="nav-icon nav-chart" aria-hidden="true"></span>Показатели</a>
          <a href="#queue"><span class="nav-icon nav-queue" aria-hidden="true"></span>Очередь</a>
          <a href="#submissions"><span class="nav-icon nav-answers" aria-hidden="true"></span>Последние ответы</a>
          <a href="#nudges"><span class="nav-icon nav-nudges" aria-hidden="true"></span>Напоминания</a>
        </nav>
        <p class="timezone"><span>Часовой пояс</span>Ташкент · UTC+5</p>
      </aside>
      <main class="dashboard" id="main" tabindex="-1">
        <header class="hero">
          <div class="hero-copy">
            <span class="demo-label">Демо</span>
            <h1>Панель куратора</h1>
            <p>Демо для тестового задания. Все цифры считаются из базы бота, кроме отмеченного допущения.</p>
          </div>
          <div class="queue-overview">
            <p>Ожидают решения</p>
            <strong>${input.queue.length}</strong>
            <a href="#queue">Перейти к очереди <span aria-hidden="true">↓</span></a>
          </div>
        </header>
        ${nearNudges ? "" : flashBox}
        <section aria-labelledby="metrics">
          <div class="section-heading">
            <h2 id="metrics">Показатели</h2><span class="section-meta">За всё время</span>
          </div>
          ${metricCards(input.metrics)}
        </section>
        <section aria-labelledby="queue">
          <div class="section-heading"><h2 id="queue">Очередь (${input.queue.length})</h2></div>
          ${
            input.queue.length === 0
              ? html`<p class="empty"><span class="empty-mark" aria-hidden="true">✓</span>Очередь пуста.</p>`
              : html`<div class="queue-list">${input.queue.map((q) => queueItem(q, input.token))}</div>`
          }
        </section>
        <section aria-labelledby="submissions">
          <div class="section-heading">
            <h2 id="submissions">Последние ответы</h2><span class="section-meta">Время Ташкента</span>
          </div>
          ${submissionsTable(input.submissions)}
        </section>
        <section aria-labelledby="nudges">
          <div class="section-heading"><h2 id="nudges">Напоминания</h2></div>
          <div class="nudge-card">${nearNudges ? flashBox : ""} ${nudgesSection(input.students, input.token)}</div>
        </section>
      </main>`,
    panelStyles,
  );
}
