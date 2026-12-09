-- Students are Telegram users. Nothing else about them is stored: id, first name and what they write.
create table students (
  id integer generated always as identity primary key,
  tg_id bigint not null unique,
  name text not null default '',
  created_at timestamptz not null default now(),
  last_active_at timestamptz not null default now()
);

-- Seeded from content/ (upsert by position), never edited at run time.
create table lessons (
  id integer generated always as identity primary key,
  position integer not null unique,
  title text not null,
  content_md text not null,
  assignment text not null,
  rubric jsonb not null
);

create table submissions (
  id integer generated always as identity primary key,
  student_id integer not null references students (id) on delete cascade,
  lesson_id integer not null references lessons (id),
  attempt integer not null,
  answer_text text not null,
  status text not null
    check (status in ('accepted', 'revise', 'escalated', 'curator_accepted', 'curator_returned')),
  -- Per-criterion verdicts, quotes, feedback and flags as the grader produced them.
  ai_result jsonb,
  -- created_at: answer received; graded_at: AI feedback ready (the "time to AI answer" metric).
  created_at timestamptz not null default now(),
  graded_at timestamptz,
  -- Final decision: by the AI (accepted / revise) or by a curator after an escalation.
  resolved_at timestamptz,
  resolved_by text check (resolved_by in ('ai', 'curator')),
  unique (student_id, lesson_id, attempt)
);

create index submissions_student_lesson on submissions (student_id, lesson_id);

create table curator_queue (
  id integer generated always as identity primary key,
  student_id integer not null references students (id) on delete cascade,
  kind text not null check (kind in ('submission', 'question')),
  -- submissions.id for kind = 'submission', messages.id for kind = 'question'.
  ref_id integer not null,
  reason text not null,
  status text not null default 'open' check (status in ('open', 'done')),
  curator_comment text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index curator_queue_open on curator_queue (created_at) where status = 'open';

-- Free-form conversation with the assistant; it reads the last few.
create table messages (
  id integer generated always as identity primary key,
  student_id integer not null references students (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  text text not null,
  created_at timestamptz not null default now()
);

create index messages_student_recent on messages (student_id, created_at desc);

create table nudges (
  id integer generated always as identity primary key,
  student_id integer not null references students (id) on delete cascade,
  lesson_id integer not null references lessons (id),
  sent_at timestamptz not null default now()
);

create index nudges_student_recent on nudges (student_id, sent_at desc);

-- Every LLM request: tokens, latency and cost, for the panel and the daily budget.
create table llm_calls (
  id integer generated always as identity primary key,
  purpose text not null,
  model text not null,
  input_tokens integer not null,
  output_tokens integer not null,
  latency_ms integer not null,
  cost_usd numeric(12, 6) not null,
  created_at timestamptz not null default now()
);

create index llm_calls_created on llm_calls (created_at);
