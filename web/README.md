# School library — the website

The same library as the Windows app, as a website: staff sign in to add books,
issue them and read the records; students sign in to look up what is on the
shelf. It runs on free hosting with no card, and it starts from the school's
existing records file rather than an empty list.

Built with Next.js (App Router) and a Postgres database. Nothing in the browser
talks to the database: every page is rendered on the server, which holds the
database password and checks the login itself.

## The two logins

| Who | Username | Password | Sees |
| --- | --- | --- | --- |
| Staff | `BPS` | `LIB2026` | Books, Issue, Records, Import, Catalogue |
| Student | `STUDENT` | `LIB2026` | Catalogue only, and nothing there can be changed |

Both are environment variables, so the passwords can be changed without
touching the code. A student who types a staff address (`/books`, `/records`,
`/import`) is sent back to the catalogue; a visitor with no login is sent to the
sign-in page. The login is a signed, HttpOnly cookie that expires after 12
hours.

The Windows app lets a student in without a password. On the open internet that
would mean anyone who found the address, so the website gives the student view
its own shared password. That is the one deliberate difference.

## Nothing indexable

- Every response carries `X-Robots-Tag: noindex, nofollow, noarchive, nosnippet`.
- `robots.txt` disallows everything, and there is no sitemap.
- Every page needs a login, so a crawler that ignores both still sees a form.
- No student name is ever put in a URL. The only things in the address are the
  two filters (`year`, `klass`), the catalogue search, and short status words.

## The database

`db/schema.sql`, run once. Two tables and one view:

```
books   id, code (BK-0001, unique), title, author, category, shelf,
        cost, supplier, bought_on, copies, added_at
issues  id, book_id -> books, student_name, student_class, student_section,
        issue_date, due_date, returned_on, created_at
```

Three rules live in the database rather than the page, so they hold whoever
calls it:

- **A copy cannot be issued twice.** A trigger locks the book row and counts the
  open issues before every insert, so the last copy cannot go to two students at
  once.
- **How many copies are free is derived**, never stored: `books_with_availability`
  counts open issues every time it is read, so it cannot drift.
- **The year of a record comes from `issue_date`**, so the year filter needs no
  extra column and no backfill. The class filter groups `student_class` and
  `student_section` as one value (`8 · B`), the same way the Windows app does.

Row level security is on with no policies, and `anon`/`authenticated` are
revoked from both tables, so the public API key Supabase hands out can read and
write nothing. The server connects as the table owner.

## Records: year and class

The Records screen takes `?year=2026&klass=8+%C2%B7+B&status=overdue`.

- The year picker is built from the years present in the issue dates, newest
  first, plus **All years**.
- The class picker is built from every class-and-section pair on an issue,
  ordered 7 · C, 8 · A, 8 · B, 9 · A … 11 · A, plus **All classes**.
- The two narrow together. `2025` with `8 · B` shows that class in that year.
- The count line above the list (`1 out, 1 overdue, 1 returned · 2026 · 10 · B`)
  is computed from the same narrowed set, so the overdue number always belongs
  to the chosen year and class. The status chips only hide rows from what is
  already on screen; they never change the counts.
- The class list is built from every issue on file, not just the chosen year, so
  it does not change shape as you move between years. A class that has no
  records in the chosen year shows the empty line instead.

## Importing the school's records

**Import** (staff only) takes `library-records.json` — the file the Windows app
keeps — and copies it in. The file is read once, in the browser upload, and is
not stored.

- **Start fresh** empties the website, then writes every book and issue. Use it
  for the first import.
- **Add to what is here** keeps books already on the site (matched by book
  number) and skips a record that is already there (same student, class,
  section, book and issue date), so running the same import twice changes
  nothing.
- Book numbers come in exactly as they are, and the numbering sequence is moved
  past them, so the next new book does not reuse `BK-0007`.
- The whole import is one transaction: if anything fails, nothing is written.
- A file that is not a records file, or has a record that cannot be read (no
  student name, no class, a deadline before its issue date), is refused with the
  first few problems named, and nothing is imported.

The same import can be run from a terminal, which is handy for a large file:

```sh
curl -X POST https://YOUR-SITE/api/import \
  -b cookies.txt -F mode=replace -F file=@library-records.json
```

## Running it locally

```sh
cp .env.example .env.local     # then fill in DATABASE_URL and SESSION_SECRET
psql "$DATABASE_URL" -f db/schema.sql
npm install
npm run build && npm start     # or: npm run dev
```

`npm test` runs the rules against a real database: the copy limit, the two
filters and their counts, the import (including running it twice), the login
cookie, and a check that no student name can reach the student catalogue.

## Putting it online

1. **Supabase** (free, no card): new project, closest region (Mumbai or
   Singapore), then paste `db/schema.sql` into the SQL editor and run it.
2. **Vercel** (free, no card): import this repository, set the project root to
   `web/`, and add three environment variables: `DATABASE_URL` (the
   **transaction pooler** string, port 6543), `SESSION_SECRET` (any long random
   string), and the two logins if they are not `BPS`/`STUDENT` with `LIB2026`.
3. Open the site, sign in as staff, and import the records file.

### What the free tiers actually allow

| | Limit | What it means here |
| --- | --- | --- |
| Supabase Free | 500 MB database | A whole school's library is a few megabytes. Even 5,000 books and 50,000 records fit many times over. |
| | 5 GB egress a month | Thousands of page views. |
| | 2 active projects | Enough for this. |
| | **Paused after 1 week of inactivity** | The real catch: during a long holiday the site goes to sleep until someone opens the dashboard and restores it. The data is kept. |
| Vercel Hobby | 100 GB data transfer a month | Far more than a school uses. |
| | 1,000,000 function invocations a month | Each page view is one. |
| | Fair use: personal, non-commercial | A school library with no ads and nothing for sale fits what the plan is for. Vercel could still ask an institution to move to Pro ($20/month) if it decided the site is organisational use. That is the one soft risk, and it is worth knowing before promising "free forever". |

Neither needs a card, and neither has a time limit on the free tier.

## Files

```
app/                 the pages (server components) and the server actions
app/api/import       the import endpoint, a plain form post so curl can use it
lib/library.js       every query and every rule
lib/token.js         the signed login cookie and the two logins
lib/db.js            one connection pool
db/schema.sql        the tables, the copy-limit trigger, the view, the locks
test/                the rules, run against a real Postgres
```
