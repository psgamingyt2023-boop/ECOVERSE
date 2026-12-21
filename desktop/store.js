'use strict';

/*
 * The records file and the rules that protect it.
 *
 * Everything the app does to the records happens here, in the main process:
 * the window asks for a change, this checks it, writes the file, and hands back
 * the new state. Two PCs can point at the same file on a shared folder, so
 * every change takes a lock, re-reads the file, applies the change and writes
 * it back. Nothing is ever edited from a stale copy.
 *
 * A save is written to a temporary file, flushed to the disk, and only then
 * renamed over the records file, so a power cut either leaves the old file or
 * the new one and never half of either. The previous good file is kept beside
 * it as <name>.backup and is used automatically if the main file is ever
 * unreadable.
 */

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const EMPTY = () => ({ version: 1, books: [], issues: [], seq: 0 });
const LOCK_TIMEOUT_MS = 6000;
const LOCK_STALE_MS = 20000;
const LIMITS = { title: 200, author: 120, studentName: 120, studentClass: 20, studentSection: 10,
  category: 40, shelf: 40, supplier: 120 };
// A book that cost more than this is a typo, not a purchase.
const MAX_COST = 1000000;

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

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* The difference between a folder that is gone and a file that is wrong matters
 * to the person at the desk, so the two get different sentences. */
function networkTrouble(err) {
  const code = err && err.code;
  return code === 'ENOENT' || code === 'EACCES' || code === 'EPERM' || code === 'ENOTDIR' ||
    code === 'ETIMEDOUT' || code === 'ENETUNREACH' || code === 'EHOSTDOWN' || code === 'ENODEV' ||
    code === 'EBUSY' || code === 'ENOSPC' || code === 'EROFS' || code === 'EIO' || code === 'UNKNOWN';
}

class RecordsFile {
  constructor(filePath) {
    this.file = filePath;
    this.lockFile = filePath + '.lock';
    this.backup = filePath + '.backup';
    // What this PC last saw. If the file disappears while we have records in
    // hand, the folder has gone away, not the library.
    this.lastGood = null;
  }

  async _readFile(file) {
    return normalize(JSON.parse(await fsp.readFile(file, 'utf8')));
  }

  /*
   * Read the records. If the main file cannot be read, fall back to the copy
   * kept beside it and put it back in place, so a half-written file or a file
   * lost to a power cut costs nothing.
   */
  async read() {
    let mainError = null;
    try {
      const state = await this._readFile(this.file);
      this.lastGood = state;
      return state;
    } catch (err) {
      mainError = err;
      if (networkTrouble(err) && err.code !== 'ENOENT') {
        throw fail('The records folder could not be reached. It is at ' + path.dirname(this.file) +
          '. Check the network or the drive, then try again.');
      }
    }

    try {
      const recovered = await this._readFile(this.backup);
      this.lastGood = recovered;
      try { await this.write(recovered); } catch (e) { /* the copy is still usable in memory */ }
      return recovered;
    } catch (err) {
      if (mainError && mainError.code === 'ENOENT') {
        const known = this.lastGood;
        if (known && (known.books.length || known.issues.length)) {
          throw fail('The records file has gone from ' + path.dirname(this.file) + '. If the folder is on a ' +
            'network drive or a USB drive, check that it is connected. Nothing has been changed.');
        }
        return EMPTY();
      }
      throw fail('The records file could not be read and the backup beside it could not be read either. ' +
        'It is at ' + this.file + '. Restore it from a copy, or check the folder is reachable.');
    }
  }

  async write(state) {
    const dir = path.dirname(this.file);
    const tmp = this.file + '.' + process.pid + '.tmp';
    const body = JSON.stringify(state, null, 2);
    let handle = null;
    try {
      await fsp.mkdir(dir, { recursive: true });
      handle = await fsp.open(tmp, 'w');
      await handle.writeFile(body, 'utf8');
      await handle.sync();       // the bytes are on the disk, not just in the cache
      await handle.close();
      handle = null;
      try {
        if (fs.existsSync(this.file)) await fsp.copyFile(this.file, this.backup);
      } catch (e) { /* a backup is a bonus, not a condition of saving */ }
      await fsp.rename(tmp, this.file);
      try {
        const dh = await fsp.open(dir, 'r');
        try { await dh.sync(); } finally { await dh.close(); }
      } catch (e) { /* Windows and some network shares will not open a folder; the rename still happened */ }
    } catch (err) {
      try { if (handle) await handle.close(); } catch (e) { /* already closed */ }
      try { await fsp.unlink(tmp); } catch (e) { /* it may never have been created */ }
      if (networkTrouble(err)) {
        throw fail('The change was not saved: the records folder could not be reached. It is at ' + dir +
          '. Check the network or the drive, then try again.');
      }
      throw fail('The change was not saved. ' + (err && err.message ? err.message : ''));
    }
  }

  /*
   * One writer at a time, across processes and across PCs when the file is on
   * a shared folder.
   *
   * The lock file holds a token, not a process number: two PCs can easily have
   * a process with the same number. After taking the lock the holder reads it
   * back, because a PC whose clock is ahead can decide the lock is stale and
   * take it over while the first one is still writing. Whoever sees someone
   * else's token in there has lost the lock and starts again, so two PCs cannot
   * both think they are writing.
   */
  async _acquire() {
    const started = Date.now();
    const token = crypto.randomUUID();
    for (;;) {
      let tookIt = false;
      try {
        const handle = await fsp.open(this.lockFile, 'wx');
        try {
          await handle.writeFile(token, 'utf8');
        } finally {
          await handle.close();
        }
        tookIt = true;
      } catch (err) {
        if (err.code !== 'EEXIST') {
          if (networkTrouble(err)) {
            throw fail('The records folder could not be reached, so nothing was saved. Check the network ' +
              'or the drive, then try again.');
          }
          throw fail('Could not write to the records folder: ' + err.message);
        }
        try {
          const info = await fsp.stat(this.lockFile);
          const age = Date.now() - info.mtimeMs;
          if (age > LOCK_STALE_MS) {
            await fsp.unlink(this.lockFile);   // a PC that died mid-write
            continue;
          }
        } catch (e) { /* the lock just went away, try again */ }
        if (Date.now() - started > LOCK_TIMEOUT_MS) {
          throw fail('The records are being changed on another PC right now. Try again in a moment.');
        }
        await wait(40);
        continue;
      }

      if (tookIt) {
        let mine = '';
        try { mine = await fsp.readFile(this.lockFile, 'utf8'); } catch (e) { mine = ''; }
        if (mine === token) return token;
        // Someone took it over while we were writing our token. Start again.
        if (Date.now() - started > LOCK_TIMEOUT_MS) {
          throw fail('The records are being changed on another PC right now. Try again in a moment.');
        }
        await wait(40);
      }
    }
  }

  /* Only ever remove our own lock: another PC may have taken it over. */
  async _release(token) {
    try {
      const mine = await fsp.readFile(this.lockFile, 'utf8');
      if (mine === token) await fsp.unlink(this.lockFile);
    } catch (e) { /* already gone */ }
  }

  async mutate(op) {
    // First run on a fresh PC: the folder the records live in may not exist yet.
    try {
      await fsp.mkdir(path.dirname(this.file), { recursive: true });
    } catch (err) {
      throw fail('The records folder could not be created: ' + path.dirname(this.file) + '. ' + err.message);
    }

    const token = await this._acquire();
    try {
      const state = await this.read();
      const result = apply(state, op);
      await this.write(state);
      this.lastGood = state;
      return { state, result };
    } finally {
      await this._release(token);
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

function within(value, field, label) {
  const text = clean(value);
  const max = LIMITS[field];
  if (text.length > max) throw fail(label + ' is too long. Keep it to ' + max + ' characters or fewer.');
  return text;
}

function apply(state, op) {
  if (!op || typeof op !== 'object') throw fail('Nothing to do.');

  switch (op.type) {
    case 'addBook': return addBook(state, op);
    case 'updateBook': return updateBook(state, op);
    case 'removeBook': return removeBook(state, op);
    case 'issueBook': return issueBook(state, op);
    case 'returnIssue': return returnIssue(state, op);
    case 'addCopies': return addCopies(state, op);
    case 'removeCopy': return removeCopy(state, op);
    default: throw fail('Unknown change: ' + String(op.type));
  }
}

function addBook(state, op) {
  const title = within(op.title, 'title', 'The title');
  const author = within(op.author, 'author', 'The author');
  const copies = Math.floor(Number(op.copies));

  if (!title) throw fail('Enter the book title.');
  if (!author) throw fail('Enter the author.');
  if (!isFinite(copies)) throw fail('Enter how many copies the library has.');
  if (copies < 1) throw fail('Copies must be 1 or more.');
  if (copies > 999) throw fail('Copies cannot be more than 999.');

  const details = readDetails(op);

  const same = state.books.find(
    (b) => clean(b.title).toLowerCase() === title.toLowerCase() &&
           clean(b.author).toLowerCase() === author.toLowerCase()
  );
  if (same) throw fail('That book is already saved as ' + same.code + '. Use + in the Copies column to add copies to it.');

  state.seq = (state.seq || 0) + 1;
  const book = {
    id: crypto.randomUUID(),
    code: 'BK-' + pad(state.seq, 4),
    title,
    author,
    category: details.category,
    shelf: details.shelf,
    cost: details.cost,
    supplier: details.supplier,
    boughtOn: details.boughtOn,
    copies,
    addedAt: new Date().toISOString()
  };
  state.books.push(book);
  return { id: book.id, code: book.code, title: book.title };
}

/*
 * Everything the school wants to know about a copy it owns: what kind of book
 * it is, exactly where it sits on the shelf, what it cost and who it was bought
 * from. The type and the shelf are required, because a book with no shelf
 * number cannot be found and a book with no type cannot be browsed.
 */
function readDetails(op) {
  const category = within(op.category, 'category', 'The type');
  const shelf = within(op.shelf, 'shelf', 'The shelf number');
  const supplier = within(op.supplier, 'supplier', 'Where it was bought');
  const cost = readCost(op.cost);
  const boughtOn = readDay(op.boughtOn);

  if (!category) throw fail('Choose the type of book.');
  if (!shelf) throw fail('Enter the shelf number where the book is kept.');
  return { category, shelf, cost, supplier, boughtOn };
}

/* The day the school bought it. Blank is allowed for books whose bill is long
 * gone; a date that has not happened yet is a typo, not a purchase. */
function readDay(value) {
  const text = clean(value);
  if (!text) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw fail('Enter the date it was bought as a date.');
  const [y, m, d] = text.split('-').map(Number);
  const when = new Date(Date.UTC(y, m - 1, d));
  if (when.getUTCFullYear() !== y || when.getUTCMonth() !== m - 1 || when.getUTCDate() !== d) {
    throw fail('That is not a real date.');
  }
  if (text > todayISO()) throw fail('The date it was bought cannot be in the future.');
  return text;
}

/* Rupees, typed as digits. Blank is allowed: the school may not know what an
 * old book cost, and a made-up zero would be a lie in the record. */
function readCost(value) {
  const text = clean(value).replace(/[\u20b9,\s]/g, '');
  if (!text) return null;
  const amount = Number(text);
  if (!isFinite(amount)) throw fail('Enter the cost as a number, for example 250.');
  if (amount < 0) throw fail('The cost cannot be less than zero.');
  if (amount > MAX_COST) throw fail('That cost looks too high. Check the amount.');
  return Math.round(amount * 100) / 100;
}

/*
 * A shelf number written wrong, a price found on the bill, a book typed as a
 * story when it is study material: all fixable after the book is saved. The
 * copy count is not changed here, because it has its own + and - buttons and
 * its own rules about copies that are out.
 */
function updateBook(state, op) {
  const book = state.books.find((b) => b.id === op.id);
  if (!book) throw fail('That book is no longer in the list.');

  const title = within(op.title, 'title', 'The title');
  const author = within(op.author, 'author', 'The author');
  if (!title) throw fail('Enter the book title.');
  if (!author) throw fail('Enter the author.');

  const details = readDetails(op);

  const same = state.books.find(
    (b) => b.id !== book.id &&
           clean(b.title).toLowerCase() === title.toLowerCase() &&
           clean(b.author).toLowerCase() === author.toLowerCase()
  );
  if (same) throw fail('That book is already saved as ' + same.code + '.');

  book.title = title;
  book.author = author;
  book.category = details.category;
  book.shelf = details.shelf;
  book.cost = details.cost;
  book.supplier = details.supplier;
  book.boughtOn = details.boughtOn;
  book.updatedAt = new Date().toISOString();
  return { id: book.id, code: book.code, title: book.title };
}

/*
 * A library buys a second copy of a book it already has, or writes one off.
 * Adding is refused past the ceiling the form uses; removing is refused while
 * the copies that are left are still out with students.
 */
function addCopies(state, op) {
  const book = state.books.find((b) => b.id === op.id);
  if (!book) throw fail('That book is no longer in the list.');
  const count = Math.floor(Number(op.count == null ? 1 : op.count));
  if (!isFinite(count) || count < 1) throw fail('Add at least one copy.');
  if (book.copies + count > 999) throw fail('A book cannot have more than 999 copies.');
  book.copies += count;
  return { id: book.id, code: book.code, copies: book.copies, added: count };
}

function removeCopy(state, op) {
  const book = state.books.find((b) => b.id === op.id);
  if (!book) throw fail('That book is no longer in the list.');
  if (book.copies <= 1) {
    throw fail('This is the only copy of ' + book.title + '. Remove the book from the list instead.');
  }
  const out = activeIssues(state, book.id);
  if (book.copies - 1 < out) {
    throw fail('All ' + book.copies + ' copies of ' + book.title + ' are out with students, so a copy cannot be ' +
      'taken off the count yet.');
  }
  book.copies -= 1;
  return { id: book.id, code: book.code, copies: book.copies, removed: 1 };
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
  const studentName = within(op.studentName, 'studentName', 'The student name');
  const studentClass = within(op.studentClass, 'studentClass', 'The class');
  const studentSection = within(op.studentSection, 'studentSection', 'The section');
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

/*
 * Point the app at another folder.
 *
 * Three cases, and each one has to be safe:
 *  - the folder has no records yet: the records in hand are written there, so
 *    moving the library to a shared folder does not lose it;
 *  - the folder already has records: those are adopted, because that is what
 *    the person chose (a second PC joining the shared folder);
 *  - the folder has a file that cannot be read: it is kept aside under a dated
 *    name so nothing is destroyed, and the records in hand are written instead.
 */
async function prepareFolder(targetFile, currentState) {
  const dir = path.dirname(targetFile);
  try {
    await fsp.mkdir(dir, { recursive: true });
  } catch (err) {
    throw fail('That folder cannot be used: ' + dir + '. ' + (err.message || ''));
  }

  let existing = null;
  let unreadable = false;
  try {
    existing = normalize(JSON.parse(await fsp.readFile(targetFile, 'utf8')));
  } catch (err) {
    if (err.code !== 'ENOENT') unreadable = true;
  }

  if (existing && (existing.books.length || existing.issues.length)) {
    return { outcome: 'adopted', books: existing.books.length, issues: existing.issues.length, setAside: null };
  }

  let setAside = null;
  if (unreadable) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    setAside = targetFile + '.unreadable-' + stamp;
    try {
      await fsp.rename(targetFile, setAside);
    } catch (err) {
      throw fail('That folder has a records file that cannot be read, and it could not be moved aside. ' +
        'Nothing was changed. ' + (err.message || ''));
    }
  }

  const store = new RecordsFile(targetFile);
  await store.write(normalize(currentState));
  return { outcome: unreadable ? 'replaced-unreadable' : 'copied', books: normalize(currentState).books.length, issues: normalize(currentState).issues.length, setAside };
}

/*
 * What a student is allowed to see, and nothing else.
 *
 * This is built in the main process from the records file, so the window a
 * student is looking at never receives the price the school paid, who it was
 * bought from, or any handle it could use to change a record. There is no
 * write path from here at all.
 */
function catalogue(state) {
  const today = todayISO();
  const books = state.books.slice().sort((a, b) => {
    const byTitle = clean(a.title).toLowerCase().localeCompare(clean(b.title).toLowerCase());
    return byTitle !== 0 ? byTitle : String(a.code).localeCompare(String(b.code));
  });
  return {
    today,
    books: books.map((book) => {
      const out = state.issues
        .filter((i) => i.bookId === book.id && !i.returnedAt)
        .sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0))
        .map((i) => ({
          studentName: i.studentName,
          studentClass: i.studentClass,
          studentSection: i.studentSection,
          dueDate: i.dueDate,
          overdue: i.dueDate < today
        }));
      return {
        code: book.code,
        title: book.title,
        author: book.author,
        category: clean(book.category),
        shelf: clean(book.shelf),
        copies: book.copies,
        available: Math.max(0, book.copies - out.length),
        out
      };
    })
  };
}

module.exports = { RecordsFile, apply, todayISO, EMPTY, prepareFolder, catalogue };
