-- Banasthali School library records — database schema
--
-- Run this once in the Supabase SQL editor (Dashboard → SQL → New query → paste → Run).
--
-- How access works, which is the whole point of this file:
--
--   The browser never touches these tables. It talks to the Edge Function in
--   supabase/functions/library, which holds the secret key and checks the staff
--   password before it does anything. Row level security is switched on with NO
--   policies at all, so the publishable key that ships in the web page can read
--   nothing and write nothing, and neither can any signed-in visitor. Only the
--   secret key the function runs with gets past RLS.
--
-- Two more things worth knowing:
--   1. There is no "available" column. How many copies are free is always
--      calculated from the issues table, so it cannot drift.
--   2. The rule that stops a book being issued when no copy is free lives in the
--      database, not in the page, so it holds no matter who calls the function.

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

create index if not exists issues_open_by_book
  on public.issues (book_id) where returned_on is null;

create index if not exists issues_due_date on public.issues (due_date);

-- ------------------------------------------- 2. the copy limit, enforced here

-- A book with 3 copies cannot have a 4th open issue. The row lock on the book
-- means two simultaneous issues of the last copy cannot both succeed.
create or replace function public.enforce_copy_limit()
returns trigger
language plpgsql
security definer
set search_path = public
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

create or replace view public.books_with_availability as
select
  b.id,
  b.code,
  b.title,
  b.author,
  b.copies,
  coalesce(out_now.n, 0)                          as on_loan,
  greatest(b.copies - coalesce(out_now.n, 0), 0)  as available
from public.books b
left join (
  select book_id, count(*) as n
    from public.issues
   where returned_on is null
   group by book_id
) out_now on out_now.book_id = b.id;

-- ------------------------------------------------- 4. row level security

-- Switched on, and deliberately given no policies. With RLS enabled and no
-- policy for a role, that role sees no rows and can change nothing. The
-- publishable key in the web page is the anon role, so it gets nothing. The
-- Edge Function uses the secret key, which bypasses RLS by design.
alter table public.books  enable row level security;
alter table public.issues enable row level security;

-- If an earlier version of this script added policies, take them away.
drop policy if exists books_read   on public.books;
drop policy if exists books_insert on public.books;
drop policy if exists books_update on public.books;
drop policy if exists books_delete on public.books;
drop policy if exists issues_read   on public.issues;
drop policy if exists issues_insert on public.issues;
drop policy if exists issues_update on public.issues;
drop policy if exists issues_delete on public.issues;

-- Belt and braces: nothing but the secret key may reach these tables, even if
-- a policy is added later by mistake.
revoke all on public.books  from anon, authenticated;
revoke all on public.issues from anon, authenticated;
revoke all on public.books_with_availability from anon, authenticated;
grant all on public.books, public.issues, public.books_with_availability to service_role;
grant usage, select on sequence public.book_code_seq to service_role;

-- ------------------------------------------------------------- 5. checks
--
-- After running this, a request with the publishable key should come back
-- empty or refused, never with rows:
--
--   curl "https://<project>.supabase.co/rest/v1/books?select=*" \
--        -H "apikey: <publishable key>"
--
-- and this, run in the SQL editor, should list no policies:
--
--   select * from pg_policies where schemaname = 'public';
