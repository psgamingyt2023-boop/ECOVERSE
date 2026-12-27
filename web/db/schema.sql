-- School library records — database schema for the website.
--
-- Run this once against the database (Supabase: SQL Editor > New query > paste
-- > Run; locally: psql "$DATABASE_URL" -f db/schema.sql). Running it twice is
-- safe.
--
-- Access model: the browser never touches these tables. Every request goes
-- through the Next.js server, which holds the database password and checks the
-- login itself. Row level security is switched on with no policies at all, so
-- the public API key that Supabase hands out can read and write nothing; only
-- the server's own connection, which is the table owner, gets through.

create sequence if not exists public.book_code_seq;

create table if not exists public.books (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique
                default 'BK-' || lpad(nextval('public.book_code_seq')::text, 4, '0'),
  title       text not null check (length(btrim(title)) between 1 and 200),
  author      text not null check (length(btrim(author)) between 1 and 120),
  category    text not null default '',
  shelf       text not null default '',
  cost        numeric(10, 2),
  supplier    text not null default '',
  bought_on   date,
  copies      integer not null default 1 check (copies between 1 and 999),
  added_at    timestamptz not null default now()
);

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

-- The two filters the Records screen offers, indexed so they stay instant as
-- the years add up.
create index if not exists issues_by_year on public.issues ((extract(year from issue_date)));
create index if not exists issues_by_class on public.issues (student_class, student_section);

-- ------------------------------------------------------- the copy limit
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
  select copies into total_copies from public.books where id = new.book_id for update;

  if total_copies is null then
    raise exception 'That book is no longer in the list.'
      using errcode = 'foreign_key_violation';
  end if;

  select count(*) into out_now
    from public.issues
   where book_id = new.book_id and returned_on is null;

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

-- ------------------------------------------------------- free copies, derived
create or replace view public.books_with_availability as
select
  b.id, b.code, b.title, b.author, b.category, b.shelf, b.cost, b.supplier,
  b.bought_on, b.copies, b.added_at,
  coalesce(out_now.n, 0)                         as on_loan,
  greatest(b.copies - coalesce(out_now.n, 0), 0) as available
from public.books b
left join (
  select book_id, count(*) as n
    from public.issues
   where returned_on is null
   group by book_id
) out_now on out_now.book_id = b.id;

-- ------------------------------------------------------- row level security
alter table public.books  enable row level security;
alter table public.issues enable row level security;

drop policy if exists books_read   on public.books;
drop policy if exists books_write  on public.books;
drop policy if exists issues_read  on public.issues;
drop policy if exists issues_write on public.issues;

revoke all on public.books  from anon, authenticated;
revoke all on public.issues from anon, authenticated;
revoke all on public.books_with_availability from anon, authenticated;
grant all on public.books, public.issues, public.books_with_availability to service_role;
grant usage, select on sequence public.book_code_seq to service_role;
