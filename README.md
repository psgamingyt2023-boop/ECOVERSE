# Library Records — Banasthali School

> **The app that ships to the school is the Windows program in [`desktop/`](desktop/README.md).**
> It holds the shared-folder records, the book details (type, shelf, cost,
> supplier) and the read-only student catalogue. The browser copy described
> below is the earlier version of the same screens, kept for reference.

A small web app for the school library: add books, issue them to students, and
see what is out and what is overdue. Plain HTML, CSS and JavaScript, no build
step.

It runs two ways from the same screens. With no database configured it saves in
the browser, so it works the moment it is opened. With a database configured it
is one library shared by every PC in the school, reached through a Supabase Edge
Function that checks the staff password on the server. Setup is in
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

The app opens on a username and password screen: **BPS / LIB2026**.

- **Shared database:** the server checks that password. It is not in this code.
  A wrong password fails at the function, and the session it returns expires
  after 12 hours. The database is closed to everything except the function.
- **Browser storage:** there is no server to ask, so the screen is a lock on the
  screen only, and the two strings are in `assets/app.js` where anyone can read
  them. That is acceptable only because the records it guards live in that one
  browser anyway.

Sign out is in the footer, for a shared machine.

## Where the records are kept

Every screen talks to one store, and the store talks to one adapter. Which
adapter is decided in `assets/storage.js`:

- `REMOTE` filled in: the shared database, through the Edge Function in
  `supabase/functions/library`. The browser never touches the tables; the
  function holds the secret key and checks the staff password. Every PC sees the
  same books and issues, and each tab re-checks every 15 seconds so changes
  appear without reloading.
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
supabase/schema.sql     the database: tables, copy limit, derived availability, locked down
supabase/functions/library/handler.js   the function: staff login and every data route
supabase/functions/library/index.ts     Deno entry point for the function
supabase/README.md      how to set the shared database up, and what it protects
```

## Running it locally

Open `index.html` in a browser, or serve the folder:

```sh
python3 -m http.server 8080
```
