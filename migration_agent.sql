-- Run after schema.sql: where the reschedule agent writes its decisions.
alter table waitlist add column slot text, add column reason text;
