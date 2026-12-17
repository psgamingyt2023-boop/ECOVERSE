# Library Records — Banasthali School

A small web app for the school library: add books, issue them to students, and
see what is out and what is overdue. Plain HTML, CSS and JavaScript, no build
step, no accounts, no keys.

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

## Where the records are kept

In the browser's local storage on the device that uses it (`banasthali.library.v1`).
That means it works today with nothing to set up, and it also means the records
live in one browser: a different device, or a different browser, starts empty.
Clearing site data clears the records.

## Moving to a shared database later

Every screen talks to one store, and the store talks to one adapter. The only
line that decides where data lives is in `assets/storage.js`:

```js
function createLibraryStore() {
  return new LibraryStore(new LocalAdapter());
}
```

A `RemoteAdapter` with the same two methods (`load` and `save` over the same
`{ books, issues, seq }` document) is already sketched in that file, unconfigured
and unused. To share records across devices, fill in its URL and publishable
key and pass it instead of `LocalAdapter`. No screen code changes.

## Files

```
index.html            the three tabs
assets/styles.css     the styling
assets/storage.js     storage layer: adapters and the store
assets/app.js         the screens
assets/favicon.svg    the tab icon
```

## Running it locally

Open `index.html` in a browser, or serve the folder:

```sh
python3 -m http.server 8080
```
