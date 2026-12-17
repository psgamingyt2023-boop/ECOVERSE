# Library Records — Banasthali School

A small web app for the school library: add books, issue them to students, and
see what is out and what is overdue. Plain HTML, CSS and JavaScript, no build
step.

It runs two ways from the same screens. With no database configured it saves in
the browser, so it works the moment it is opened. With a database configured it
is one library shared by every PC in the school, which is the setup described in
`supabase/README.md`.

## What it does

- **Books** — add a book (title, author, number of copies). Each book gets its
  own book ID (`BK-0001`, `BK-0002`, ...). The list shows how many copies are
  on the shelf right now. A book can be removed only when no copy is out.
- **Issue** — pick the book by typing part of the title, author or book ID and
  tapping the matching choice; the list shows how many copies are free. Then
  the student's name, class, section, the issue date and the return deadline
  (defaults to 14 days). A book with no copies left cannot be issued.
- **Records** — every issue with the deadline and its status: out, overdue
  (with days late), or returned. Filter by All / Out / Overdue / Returned, and
  take a book back to free the copy.

## Signing in

The app opens on a username and password screen: **BPS / LIB2026**. It keeps a
casual visitor out of the records. It is not security, because those two strings
are in the page source where anyone can read them. What actually protects the
records is the database login described in `supabase/README.md`.

Sign out is in the footer, for a shared machine.

## Where the records are kept

Every screen talks to one store, and the store talks to one adapter. Which
adapter is decided in `assets/storage.js`:

- `REMOTE` filled in: the shared Supabase database. Every PC sees the same
  books and issues, and each tab re-checks every 15 seconds so changes appear
  without reloading.
- `REMOTE` empty: browser storage on this device (`banasthali.library.v1`).
  Works with no setup, and the records live in that one browser. This is the
  fallback, not the setup in use.

The screens do not know or care which one is in use.

## Files

```
index.html              the sign-in screen and the three tabs
assets/styles.css       the styling
assets/storage.js       storage layer: browser adapter, database adapter, the store
assets/app.js           the screens, the sign-in gate, the refresh timer
assets/favicon.svg      the tab icon
supabase/schema.sql     the database: tables, copy limit, derived availability, policies
supabase/README.md      how to set the shared database up, and what it protects
```

## Running it locally

Open `index.html` in a browser, or serve the folder:

```sh
python3 -m http.server 8080
```
