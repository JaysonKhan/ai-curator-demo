-- The lesson whose assignment the student opened last: their next text message is the answer to it.
-- Cleared once the answer is accepted or goes to a curator.
alter table students add column current_lesson_id integer references lessons (id);
