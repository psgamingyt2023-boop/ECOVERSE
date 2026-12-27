# School Library Records — Windows app

The school library's records, as an installed Windows program. Add books with
everything the school needs to know about a copy, issue them to students, see
what is out and overdue, and let students browse the catalogue themselves.

## Install

Run `SchoolLibraryRecords-Setup-1.6.0.exe`. It is an ordinary Windows
installer:

- it asks where to install (the default is `%LOCALAPPDATA%\School Library
  Records`), copies the program there, and offers to open it at the end;
- it puts a **Library Records** shortcut on the desktop and in the Start menu;
- it appears in **Settings > Apps** as *School Library Records*, with its
  version number and a working **Uninstall**;
- it needs no administrator password, because everything it writes belongs to
  the user who runs it;
- running a newer installer installs over the old copy and keeps the records
  file and the saved settings exactly as they are.

The app is not code-signed, so Windows may show "Windows protected your PC" the
first time. Choose **More info → Run anyway**. That warning appears because the
publisher certificate costs money, not because anything is wrong with the file.

To remove it, uninstall **School Library Records** from Windows Settings →
Apps. The uninstaller removes the program, the shortcuts and its Settings entry,
and asks before deleting the records: answer No to keep the library for a later
install.

## Opening it

The first screen offers two choices, and nothing else:

- **Teacher** asks for the staff username and password, `BPS` / `LIB2026`, and
  opens the library itself: Books, Issue and Records.
- **Student** asks for nothing and opens straight into the catalogue.

The password is checked by the app itself, not by the window, so a wrong one is
refused before any record is read. It is stored as a hash, never as text.

From Student mode, **Teacher sign in** at the bottom of the window asks for that
password again. There is no other way from one to the other.

## What a book records

Every book carries:

| Field | Why |
| --- | --- |
| Title, Author | What it is and who wrote it |
| **Type** | Story, Horror, Funny, Study material, Reference, Magazine, or a type you type yourself |
| **Shelf number** | Exactly where it sits, e.g. `A-3`. Required: a book with no shelf number cannot be found |
| **Cost to school** | What it cost, in rupees. Can be left blank for an old book whose bill is gone |
| **Bought from** | The shop or supplier |
| **Purchased on** | The day the school bought it. Can be left blank for an old book |
| Copies | How many the library owns; `+` and `-` beside the count as copies arrive or are written off |

The type and the shelf are required when a book is saved. The cost and the shop
can be filled in later, which is what to do for books already in the list: the
saved-books line says how many still need details, and **Edit** on the row fixes
one.

Books can be filtered by type above the list, and study material is a type of its
own, so the textbooks can be seen apart from the stories in one click.

Under the list is a count line: how many of the books are on the shelf right now
out of the total, how many copies that is, how many copies are out with
students, how many books are study material, and how many still need a shelf or
a type. Beside it is **Download Excel**, which saves every book and every issue
as a real spreadsheet (`.xlsx`) with two sheets: Books and Issued.

## Student mode

The catalogue is what the **Student** choice opens, and it is a read-only catalogue of every book the school has:
title, author, type, shelf number, how many copies are on the shelf, and, when a
copy is out, which student has it and the date it is due back. It has a search
box (title, author, shelf number or type), a filter by type, and a switch for
only the books on the shelf now. Under the list is a count line and its own
**Download Excel**, which saves the catalogue as a spreadsheet without the price
or the shop.

Nothing in it can change a record. There is no form, no button that saves, the
app's own process refuses every change while Student mode is open, and the list
is built from a copy that has the price and the supplier stripped out before the
screen ever sees it.

## Where the records are

One file: `library-records.json`, in `Documents\School Library` by default.
The app shows the exact path at the bottom of the window.

**Several PCs.** Put that file somewhere they can all reach and point each PC at
it once: **Change records folder** at the bottom of the window, choose the shared
folder, done. Moving to an empty folder carries the records across; pointing at a
folder that already has records uses those, so a second PC joins the library
instead of overwriting it. Every PC then works on the same records, and each one
re-reads the file every few seconds so a book added on one PC appears on the
others.

Changes are written under a lock, so two PCs saving at the same moment cannot
overwrite each other. If the folder is on the network and someone opens the file
in Excel or Notepad, close it there — the app will say the records are busy
rather than corrupt them.

**Backups.** The app keeps the last good copy of the file beside it as
`library-records.json.backup`, and puts it back automatically if the main file is
ever unreadable. Copy `library-records.json` somewhere safe now and then as well;
it is a plain text file and it is the whole library.

**If something goes wrong.** A save is written to a temporary file, flushed to
disk, and only then swapped in, so switching a PC off or losing the network
mid-save leaves either the old records or the new ones and never half of either.
A folder that has gone away is reported in plain words, and nothing is written.
A lock left behind by a PC that crashed is taken over after twenty seconds.

## What it does

Teacher mode has three tabs:

- **Books** — add a book with all the details above. Each book gets its own
  number (`BK-0001`). The list shows the type, the shelf, the cost, the shop, how
  many copies there are and how many are free, with `+` and `-` beside the count
  for the day another copy arrives or one is written off. The count can never
  drop below the copies that are out, and the last copy cannot be written off
  (remove the book instead). A book can only be removed while no copy is out and
  no issue record points at it.
- **Issue** — type part of a title, author, shelf number or book number, then tap
  the matching book; each match shows its shelf so it can be fetched without
  looking it up. Student name, class, section, issue date and return deadline (14
  days by default). A book with no copies free cannot be issued.
- **Records** — every issue with the book's shelf, its deadline and its status:
  out, overdue (with the days late), or returned. Two pickers narrow the list:
  **Year**, taken from the issue date already on the record (newest year first,
  or All years), and **Class**, the class and section as one value (`8 · B`, or
  All classes). They work together, so 2025 with `8 · B` shows that class in
  that year. The count line above the list counts what is on screen, so the
  overdue number always belongs to the chosen year and class. Filter by status,
  and take a book back to free the copy.

## For whoever maintains this

- `main.js` — the window, the sign-in check, the settings, and the IPC the window
  is allowed to call. `catalogue:state` is the one channel that works before
  sign-in, and it returns only what a student may see.
- `store.js` — the records file: the rules, the lock, the atomic write with
  fsync, the backup and its recovery, the folder-move decisions, and the
  projection the student catalogue is built from.
- `preload.js` — the only bridge; the window has no Node and no file access.
- `renderer/` — the screens. Same HTML/CSS/JS as the web version.
- `installer/installer.nsi` — the Windows installer: where it installs, the
  shortcuts, the Settings > Apps entry and the uninstaller.
- `installer/app.ico`, `installer/README.txt` — the icon on the shortcuts, and
  the note that lands in the install folder.
- `test/store.test.js` — the rules, tested directly with invented records:
  `npm test`.

Build the installer on Linux or Windows with:

```sh
npm install
npm run build:win      # or: sh installer/build-installer.sh
```

That runs `electron-builder --win dir` to package the app, trims the language
files the app does not use, then compiles `installer/installer.nsi` with NSIS's
own Linux compiler (the copy electron-builder downloads to
`~/.cache/electron-builder/nsis/`). No Wine and no Windows machine is involved,
and the installer it produces is a normal NSIS setup with an uninstaller, not an
archive that unpacks itself.
