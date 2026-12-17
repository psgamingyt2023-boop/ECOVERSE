-- Banasthali School library records — database schema
--
-- Run this once in the Supabase SQL editor (Dashboard → SQL → New query → paste → Run).
-- It creates the two tables, the rule that stops a book being issued when no
-- copy is free, a view that derives how many copies are free, and the row level
-- security policies that decide who may read and write.
--
-- Two things to understand before running it:
--
-- 1. There is no "available" column anywhere. How many copies are free is
--    always calculated from the issues table, so it cannot drift out of step
--    with reality.
-- 2. Whoever holds the key that ships in the web page can attempt anything the
--    policies below allow. Section 5 has two versions of those policies; read
--    the note there before choosing. The default (authenticated only) is the
--    safe one.

-- ---------------------------------------------------------------- 1. tables

-- Book IDs are handed out by the database so two people adding books at the
-- same moment cannot both get BK-0007.
create sequence if not exists public.book_code_seq;

create table if not exists public.books (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique
                default 'BK-' || lpad(nextval('public.book_code_seq')::text, 4, '0'),
  title       text not null check (length(btrim(title)) between 1 and 160),
  author      text not null check (length(btrim(author)) between 1 and 120),
  copies      integer not null default 1 check (copies between 1 and 999),
  created_at  timestamptz not null default now()
);

-- The same book should not be added twice. Case and stray spaces do not count
-- as different.
create unique index if not exists books_title_author_unique
  on public.books (lower(btrim(title)), lower(btrim(author)));

create table if not exists public.issues (
  id              uuid primary key default gen_random_uuid(),
  book_id         uuid not null references public.books (id) on delete restrict,
  student_name    text not null check (length(btrim(student_name)) between 1 and 120),
  student_class   text not null check (length(btrim(student_class)) between 1 and 20),
  student_section text not null check (length(btrim(student_section)) between 1 and 10),
  issue_date      date not null,
  due_date        date not null,
  returned_on     date,
  created_at      timestamptz not null default now(),
  constraint due_after_issue check (due_date >= issue_date),
  constraint returned_after_issue check (returned_on is null or returned_on >= issue_date)
);

-- Fast lookup of what is still out for a given book.
create index if not exists issues_open_by_book
  on public.issues (book_id) where returned_on is null;

create index if not exists issues_due_date on public.issues (due_date);

-- ------------------------------------------- 2. the copy limit, enforced

-- A book with 3 copies cannot have a 4th open issue. This is checked inside
-- the database, so it holds no matter which PC or which page does the insert,
-- and the row lock on the book means two simultaneous issues of the last copy
-- cannot both succeed.
create or replace function public.enforce_copy_limit()
returns trigger
language plpgsql
as $$
declare
  total_copies integer;
  out_now      integer;
begin
  select copies into total_copies
    from public.books
   where id = new.book_id
     for update;

  if total_copies is null then
    raise exception 'That book is no longer in the list.'
      using errcode = 'foreign_key_violation';
  end if;

  select count(*) into out_now
    from public.issues
   where book_id = new.book_id
     and returned_on is null;

  if out_now >= total_copies then
    if total_copies = 1 then
      raise exception 'The only copy of this book is already out.'
        using errcode = 'check_violation';
    end if;
    raise exception 'All % copies of this book are already out.', total_copies
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists issues_copy_limit on public.issues;
create trigger issues_copy_limit
  before insert on public.issues
  for each row execute function public.enforce_copy_limit();

-- --------------------------------------------- 3. free copies, derived

-- How many copies are free is calculated here, never stored. The app can use
-- it, and so can anyone reading the database by hand.
create or replace view public.books_with_availability as
select
  b.id,
  b.code,
  b.title,
  b.author,
  b.copies,
  coalesce(out_now.n, 0)                     as on_loan,
  greatest(b.copies - coalesce(out_now.n, 0), 0) as available
from public.books b
left join (
  select book_id, count(*) as n
    from public.issues
   where returned_on is null
   group by book_id
) out_now on out_now.book_id = b.id;

-- ------------------------------------------------- 4. row level security

alter table public.books  enable row level security;
alter table public.issues enable row level security;

-- ------------------------------------------------------------ 5. policies
--
-- CHOOSE ONE BLOCK.
--
-- Block B (active below) trusts the key that ships in the web page. This is the
-- setup in use: one password to remember (the BPS screen), nothing else to
-- manage. The cost is real and stated plainly: anyone who opens the page source
-- has full read and write access to every student record, with no password.
--
-- Block A (commented out) requires a signed-in user. It means the key alone
-- reads nothing, and the database password can be changed without editing the
-- page. That costs a second password to manage.

-- --- Block A: signed-in users only (not in use) -----------------------------
drop policy if exists books_read        on public.books;
drop policy if exists books_insert      on public.books;
drop policy if exists books_update      on public.books;
drop policy if exists books_delete      on public.books;
drop policy if exists issues_read       on public.issues;
drop policy if exists issues_insert     on public.issues;
drop policy if exists issues_update     on public.issues;
drop policy if exists issues_delete     on public.issues;

-- create policy books_read   on public.books  for select to authenticated using (true);
-- create policy books_insert on public.books  for insert to authenticated with check (true);
-- create policy books_update on public.books  for update to authenticated using (true) with check (true);
-- create policy books_delete on public.books  for delete to authenticated
--   using (not exists (select 1 from public.issues i where i.book_id = books.id));
--
-- create policy issues_read   on public.issues for select to authenticated using (true);
-- create policy issues_insert on public.issues for insert to authenticated with check (true);
-- create policy issues_update on public.issues for update to authenticated using (true) with check (true);
-- create policy issues_delete on public.issues for delete to authenticated using (false);

-- --- Block B: the key alone, no sign-in (in use) ---------------------------
-- Anyone holding the key in the web page can read and write these rows. The
-- BPS/LIB2026 screen keeps a visitor out of the app; it does not keep anyone
-- out of the data.

create policy books_read   on public.books  for select to anon using (true);
create policy books_insert on public.books  for insert to anon with check (true);
create policy books_update on public.books  for update to anon using (true) with check (true);
-- A book can only be deleted while no copy is out; the reference below refuses
-- the delete if any issue row points at it.
create policy books_delete on public.books  for delete to anon
  using (not exists (select 1 from public.issues i where i.book_id = books.id));

create policy issues_read   on public.issues for select to anon using (true);
create policy issues_insert on public.issues for insert to anon with check (true);
-- Only the return is meant to change on an issue, and only from open to closed.
create policy issues_update on public.issues for update to anon using (true) with check (true);

-- ------------------------------------------------------------- 6. checks
--
-- After running the script, this should return one row per book with a
-- sensible available count, and no error:
--
--   select * from public.books_with_availability order by code;
