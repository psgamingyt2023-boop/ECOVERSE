# Banasthali Library Records — Windows app

The school library's records, as an installed Windows program. Add books, issue
them to students, and see what is out and overdue.

## Install

Run `BanasthaliLibraryRecords-Setup-1.0.0.exe`. It installs for the current
Windows user, adds a **Library Records** shortcut to the desktop and the Start
menu, and opens the app when it finishes.

The app is not code-signed, so Windows may show "Windows protected your PC" the
first time. Choose **More info → Run anyway**. That warning appears because the
publisher certificate costs money, not because anything is wrong with the file.

To remove it, uninstall **Banasthali Library Records** from Windows Settings →
Apps. The records file is not deleted by the uninstaller.

## Sign in

Username `BPS`, password `LIB2026`.

The password is checked by the app itself, not by the window, so a wrong one is
refused before any record is read. It is stored as a hash, never as text.

## Where the records are

One file: `library-records.json`, in `Documents\Banasthali Library` by default.
The app shows the exact path at the bottom of the window.

**Several PCs.** Put that file somewhere they can all reach and point each PC at
it once: **Change records folder** at the bottom of the window, choose the shared
folder, done. Every PC then works on the same records, and each one re-reads the
file every few seconds so a book added on one PC appears on the others.

Changes are written under a lock, so two PCs saving at the same moment cannot
overwrite each other. If the folder is on the network and someone opens the file
in Excel or Notepad, close it there — the app will say the records are busy
rather than corrupt them.

**Backups.** Copy `library-records.json` somewhere safe now and then. It is a
plain text file; that is the whole library.

## What it does

- **Books** — add a book with title, author and number of copies. Each book gets
  its own number (`BK-0001`). The list shows how many copies are free. A book
  can only be removed while no copy is out and no issue record points at it.
- **Issue** — type part of a title, author or book number, then tap the matching
  book. Student name, class, section, issue date and return deadline (14 days by
  default). A book with no copies free cannot be issued.
- **Records** — every issue with its deadline and status: out, overdue (with the
  days late), or returned. Filter, and take a book back to free the copy.

## For whoever maintains this

- `main.js` — the window, the sign-in check, the settings, and the IPC the window
  is allowed to call.
- `store.js` — the records file: the rules, the lock, and the atomic write.
- `preload.js` — the only bridge; the window has no Node and no file access.
- `renderer/` — the screens. Same HTML/CSS/JS as the web version.

Build the installer on Linux or Windows with:

```sh
npm install
npx electron-builder --win nsis
```

This machine has no Wine, so the shipped installer is built as a self-extracting
archive around the same packaged app (`electron-builder --win dir`, then 7-Zip's
SFX). The result installs to `%LOCALAPPDATA%\Banasthali Library Records`.
