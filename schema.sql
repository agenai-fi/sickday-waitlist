-- Run once in the Supabase SQL editor.
create table waitlist (
  id bigint generated always as identity primary key,
  owner text not null check (length(owner) between 1 and 40),
  pet text not null check (length(pet) between 1 and 40),
  wants text not null default 'Any time' check (wants in ('Any time','Morning','Afternoon')),
  created_at timestamptz not null default now()
);
alter table waitlist enable row level security;
create policy "anyone can read" on waitlist for select using (true);
create policy "anyone can join" on waitlist for insert with check (true);
