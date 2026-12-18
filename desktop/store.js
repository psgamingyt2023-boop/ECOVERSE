'use strict';

/*
 * The records file and the rules that protect it.
 *
 * Everything the app does to the records happens here, in the main process:
 * the renderer asks for a change, this checks it, writes the file, and hands
 * back the new state. Two PCs can point at the same file on a shared folder,
 * so every change takes a lock, re-reads the file, applies the change and
 * writes it back. Nothing is ever edited from a stale copy.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const EMPTY = () => ({ version: 1, books: [], issues: [], seq: 0 });
const LOCK_TIMEOUT_MS = 4000;
const LOCK_STALE_MS = 15000;

function fail(message) {
  const err = new Error(message);
  err.userMessage = message;
  return err;
}

function clean(value) {
  return String(value == null ? '' : value).trim().replace(/\s+/g, ' ');
}

function pad(n, width) {
  const s = String(n);
  return '0'.repeat(Math.max(0, width - s.length)) + s;
}

function todayISO() {
  const d = new Date();
  return d.getFullYear() + '-' + pad(d.getMonth() + 1, 2) + '-' + pad(d.getDate(), 2);
}

function normalize(raw) {
  const state = EMPTY();
  if (raw && typeof raw === 'object') {
    if (Array.isArray(raw.books)) state.books = raw.books.filter((b) => b && typeof b === 'object');
    if (Array.isArray(raw.issues)) state.issues = raw.issues.filter((i) => i && typeof i === 'object');
    if (Number.isFinite(raw.seq)) state.seq = raw.seq;
  }
  return state;
}

function sleep(ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) { /* small busy wait, this runs once per click */ }
}

class RecordsFile {
  constructor(filePath) {
    this.file = filePath;
    this.lockFile = filePath + '.lock';
  }

  read() {
    try {
      return normalize(JSON.parse(fs.readFileSync(this.file, 'utf8')));
    } catch (err) {
      if (err.code === 'ENOENT') return EMPTY();
      // A half-written or hand-edited file must not take the app down.
      throw fail('The records file could not be read. It is at ' + this.file +
        '. Check that the folder is reachable, or restore the file from a backup.');
    }
  }

  write(state) {
    const dir = path.dirname(this.file);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = this.file + '.' + process.pid + '.tmp';
    const body = JSON.stringify(state, null, 2);
    fs.writeFileSync(tmp, body, 'utf8');
    fs.renameSync(tmp, this.file);
  }

  // One writer at a time, across processes and across PCs when the file is on
  // a shared folder.
  _acquire() {
    const started = Date.now();
    for (;;) {
      try {
        const fd = fs.openSync(this.lockFile, 'wx');
        fs.writeSync(fd, String(process.pid));
        fs.closeSync(fd);
        return;
      } catch (err) {
        if (err.code !== 'EEXIST') throw fail('Could not write to the records folder: ' + err.message);
        try {
          const age = Date.now() - fs.statSync(this.lockFile).mtimeMs;
          if (age > LOCK_STALE_MS) {
            fs.unlinkSync(this.lockFile);   // a PC that died mid-write
            continue;
          }
        } catch (e) { /* the lock just went away, try again */ }
        if (Date.now() - started > LOCK_TIMEOUT_MS) {
          throw fail('The records are being changed on another PC right now. Try again in a moment.');
        }
        sleep(40);
      }
    }
  }

  _release() {
    try { fs.unlinkSync(this.lockFile); } catch (e) { /* already gone */ }
  }

  mutate(op) {
    // First run on a fresh PC: the folder the records live in may not exist
    // yet, and the lock file has to go somewhere.
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
    } catch (err) {
      throw fail('The records folder could not be created: ' + this.file + '. ' + err.message);
    }
    this._acquire();
    try {
      const state = this.read();
      const result = apply(state, op);
      this.write(state);
      return { state, result };
    } finally {
      this._release();
    }
  }

  snapshot() {
    return this.read();
  }
}

/* ---------- the rules ---------- */

function activeIssues(state, bookId) {
  return state.issues.filter((i) => i.bookId === bookId && !i.returnedAt).length;
}

function apply(state, op) {
  if (!op || typeof op !== 'object') throw fail('Nothing to do.');

  switch (op.type) {
    case 'addBook': return addBook(state, op);
    case 'removeBook': return removeBook(state, op);
    case 'issueBook': return issueBook(state, op);
    case 'returnIssue': return returnIssue(state, op);
    default: throw fail('Unknown change: ' + String(op.type));
  }
}

function addBook(state, op) {
  const title = clean(op.title);
  const author = clean(op.author);
  const copies = Math.floor(Number(op.copies));

  if (!title) throw fail('Enter the book title.');
  if (!author) throw fail('Enter the author.');
  if (!isFinite(copies) || copies < 1) throw fail('Copies must be 1 or more.');
  if (copies > 999) throw fail('Copies cannot be more than 999.');

  const same = state.books.find(
    (b) => clean(b.title).toLowerCase() === title.toLowerCase() &&
           clean(b.author).toLowerCase() === author.toLowerCase()
  );
  if (same) throw fail('That book is already saved as ' + same.code + '. Add copies to it instead.');

  state.seq = (state.seq || 0) + 1;
  const book = {
    id: crypto.randomUUID(),
    code: 'BK-' + pad(state.seq, 4),
    title,
    author,
    copies,
    addedAt: new Date().toISOString()
  };
  state.books.push(book);
  return { id: book.id, code: book.code, title: book.title };
}

function removeBook(state, op) {
  const index = state.books.findIndex((b) => b.id === op.id);
  if (index === -1) throw fail('That book is no longer in the list.');
  if (activeIssues(state, op.id) > 0) {
    throw fail('This book is still out with a student. Take it back before removing it.');
  }
  if (state.issues.some((i) => i.bookId === op.id)) {
    throw fail('This book has issue records against it, so it stays in the list.');
  }
  state.books.splice(index, 1);
  return { removed: true };
}

function issueBook(state, op) {
  const studentName = clean(op.studentName);
  const studentClass = clean(op.studentClass);
  const studentSection = clean(op.studentSection);
  const issueDate = clean(op.issueDate);
  const dueDate = clean(op.dueDate);

  if (!op.bookId) throw fail('Pick the book from the list.');
  if (!studentName) throw fail('Enter the student name.');
  if (!studentClass) throw fail('Enter the class.');
  if (!studentSection) throw fail('Enter the section.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) throw fail('Enter the issue date.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) throw fail('Enter the return deadline.');
  if (dueDate < issueDate) throw fail('The return deadline cannot be before the issue date.');

  const book = state.books.find((b) => b.id === op.bookId);
  if (!book) throw fail('That book is no longer in the list.');

  const out = activeIssues(state, book.id);
  if (out >= book.copies) {
    throw fail(book.copies === 1
      ? 'The only copy of ' + book.title + ' is already out.'
      : 'All ' + book.copies + ' copies of ' + book.title + ' are already out.');
  }

  const issue = {
    id: crypto.randomUUID(),
    bookId: book.id,
    bookCode: book.code,
    bookTitle: book.title,
    studentName,
    studentClass,
    studentSection,
    issueDate,
    dueDate,
    returnedAt: null,
    createdAt: new Date().toISOString()
  };
  state.issues.push(issue);
  return { id: issue.id, bookTitle: book.title, dueDate };
}

function returnIssue(state, op) {
  const issue = state.issues.find((i) => i.id === op.id);
  if (!issue) throw fail('That record is no longer there.');
  if (issue.returnedAt) return { already: true };
  issue.returnedAt = todayISO();
  return { returned: true };
}

module.exports = { RecordsFile, apply, todayISO, EMPTY };
