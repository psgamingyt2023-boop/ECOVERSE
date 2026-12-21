'use strict';

/*
 * The rules behind the library app, tested against the records layer directly.
 * No real student is in here: every name is invented.
 *
 * Run with:  npm test
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');

const { apply, catalogue, RecordsFile, prepareFolder, EMPTY } = require('../store');

const BOOK = {
  title: 'Gunahon Ka Devta',
  author: 'Dharamvir Bharati',
  category: 'Story',
  shelf: 'A-3',
  cost: '250',
  supplier: 'Gupta Book Depot',
  copies: 2
};

function fresh() {
  return { version: 1, books: [], issues: [], seq: 0 };
}

function add(state, over) {
  return apply(state, Object.assign({ type: 'addBook' }, BOOK, over || {}));
}

function issue(state, bookId, over) {
  return apply(state, Object.assign({
    type: 'issueBook',
    bookId,
    studentName: 'Test Student',
    studentClass: '8',
    studentSection: 'B',
    issueDate: '2026-01-10',
    dueDate: '2026-01-24'
  }, over || {}));
}

/* ---------- adding a book ---------- */

test('a book keeps its type, shelf, cost and supplier', () => {
  const state = fresh();
  const saved = add(state);
  assert.strictEqual(saved.code, 'BK-0001');
  const book = state.books[0];
  assert.strictEqual(book.category, 'Story');
  assert.strictEqual(book.shelf, 'A-3');
  assert.strictEqual(book.cost, 250);
  assert.strictEqual(book.supplier, 'Gupta Book Depot');
  assert.strictEqual(book.copies, 2);
});

test('the shelf number is required', () => {
  const state = fresh();
  assert.throws(() => add(state, { shelf: '   ' }), /shelf number/i);
  assert.strictEqual(state.books.length, 0);
});

test('the type is required', () => {
  const state = fresh();
  assert.throws(() => add(state, { category: '' }), /type of book/i);
  assert.strictEqual(state.books.length, 0);
});

test('a cost can be left blank, and blank means unknown rather than zero', () => {
  const state = fresh();
  add(state, { cost: '' });
  assert.strictEqual(state.books[0].cost, null);
});

test('a cost typed with a rupee sign and commas is read as a number', () => {
  const state = fresh();
  add(state, { cost: '\u20b91,250.50' });
  assert.strictEqual(state.books[0].cost, 1250.5);
});

test('a cost that is not a number, negative, or absurd is refused', () => {
  const state = fresh();
  assert.throws(() => add(state, { cost: 'two hundred' }), /number/i);
  assert.throws(() => add(state, { cost: '-5' }), /less than zero/i);
  assert.throws(() => add(state, { cost: '99999999' }), /too high/i);
  assert.strictEqual(state.books.length, 0);
});

test('the same title by the same author cannot be added twice', () => {
  const state = fresh();
  add(state);
  assert.throws(() => add(state), /already saved as BK-0001/i);
});

test('a shelf number longer than the field allows is refused', () => {
  const state = fresh();
  assert.throws(() => add(state, { shelf: 'A'.repeat(41) }), /too long/i);
});

/* ---------- fixing a book after it is saved ---------- */

test('a saved book can be given a shelf, a type, a cost and a supplier later', () => {
  const state = fresh();
  const saved = add(state, { shelf: 'A-3', category: 'Story', cost: '100', supplier: 'Old Shop' });
  apply(state, {
    type: 'updateBook',
    id: saved.id,
    title: 'Gunahon Ka Devta',
    author: 'Dharamvir Bharati',
    category: 'Study material',
    shelf: 'C-12',
    cost: '375',
    supplier: 'Delhi Book House'
  });
  const book = state.books[0];
  assert.strictEqual(book.category, 'Study material');
  assert.strictEqual(book.shelf, 'C-12');
  assert.strictEqual(book.cost, 375);
  assert.strictEqual(book.supplier, 'Delhi Book House');
  assert.ok(book.updatedAt, 'the edit is stamped');
});

test('editing a book still insists on a shelf and a type', () => {
  const state = fresh();
  const saved = add(state);
  const base = {
    type: 'updateBook', id: saved.id, title: BOOK.title, author: BOOK.author,
    category: 'Story', shelf: 'A-3', cost: '250', supplier: 'Gupta Book Depot'
  };
  assert.throws(() => apply(state, Object.assign({}, base, { shelf: '' })), /shelf number/i);
  assert.throws(() => apply(state, Object.assign({}, base, { category: '' })), /type of book/i);
});

test('editing a book cannot make it a duplicate of another one', () => {
  const state = fresh();
  add(state);
  const second = add(state, { title: 'Chandrakanta', author: 'Devaki Nandan Khatri' });
  assert.throws(() => apply(state, {
    type: 'updateBook', id: second.id, title: BOOK.title, author: BOOK.author,
    category: 'Story', shelf: 'A-4', cost: '', supplier: ''
  }), /already saved as BK-0001/i);
});

test('editing a book that is gone says so', () => {
  const state = fresh();
  assert.throws(() => apply(state, {
    type: 'updateBook', id: 'nope', title: 'x', author: 'y', category: 'Story', shelf: 'A-1'
  }), /no longer in the list/i);
});

test('a book edited while it is out keeps the issue pointing at it', () => {
  const state = fresh();
  const saved = add(state);
  issue(state, saved.id);
  apply(state, {
    type: 'updateBook', id: saved.id, title: 'Gunahon Ka Devta (Hindi)', author: BOOK.author,
    category: 'Story', shelf: 'B-1', cost: '250', supplier: 'Gupta Book Depot'
  });
  const view = catalogue(state);
  assert.strictEqual(view.books[0].title, 'Gunahon Ka Devta (Hindi)');
  assert.strictEqual(view.books[0].shelf, 'B-1');
  assert.strictEqual(view.books[0].out.length, 1);
});

/* ---------- the purchase date ---------- */

test('the day it was bought is kept with the price and the shop', () => {
  const state = fresh();
  add(state, { boughtOn: '2025-06-14' });
  assert.strictEqual(state.books[0].boughtOn, '2025-06-14');
});

test('a purchase date can be left blank', () => {
  const state = fresh();
  add(state, { boughtOn: '' });
  assert.strictEqual(state.books[0].boughtOn, '');
});

test('a purchase date that is not a date, or not real, or in the future is refused', () => {
  const state = fresh();
  assert.throws(() => add(state, { boughtOn: '14 June 2025' }), /as a date/i);
  assert.throws(() => add(state, { boughtOn: '2025-02-30' }), /not a real date/i);
  assert.throws(() => add(state, { boughtOn: '2099-01-01' }), /future/i);
  assert.strictEqual(state.books.length, 0);
});

test('the purchase date can be corrected after the book is saved', () => {
  const state = fresh();
  const saved = add(state, { boughtOn: '' });
  apply(state, {
    type: 'updateBook', id: saved.id, title: BOOK.title, author: BOOK.author,
    category: 'Story', shelf: 'A-3', cost: '250', supplier: 'Gupta Book Depot',
    boughtOn: '2025-04-01'
  });
  assert.strictEqual(state.books[0].boughtOn, '2025-04-01');
});

/* ---------- records made before this version ---------- */

test('a records file from before this version still opens, and its books can be given a shelf', () => {
  const old = {
    version: 1,
    seq: 1,
    books: [{ id: 'b1', code: 'BK-0001', title: 'Old Book', author: 'Someone', copies: 1, addedAt: '2025-05-01T00:00:00.000Z' }],
    issues: [{
      id: 'i1', bookId: 'b1', bookCode: 'BK-0001', bookTitle: 'Old Book',
      studentName: 'Test Student', studentClass: '7', studentSection: 'A',
      issueDate: '2025-05-02', dueDate: '2025-05-16', returnedAt: null
    }]
  };
  const view = catalogue(old);
  assert.strictEqual(view.books.length, 1);
  assert.strictEqual(view.books[0].shelf, '', 'no shelf yet, and that is not an error');
  assert.strictEqual(view.books[0].category, '');
  assert.strictEqual(view.books[0].available, 0);

  apply(old, {
    type: 'updateBook', id: 'b1', title: 'Old Book', author: 'Someone',
    category: 'Story', shelf: 'D-9', cost: '', supplier: ''
  });
  assert.strictEqual(old.books[0].shelf, 'D-9');
});

/* ---------- the copy count is unchanged ---------- */

test('copies can still be added and written off, and never below what is out', () => {
  const state = fresh();
  const saved = add(state);
  apply(state, { type: 'addCopies', id: saved.id, count: 1 });
  assert.strictEqual(state.books[0].copies, 3);
  issue(state, saved.id);
  issue(state, saved.id);
  issue(state, saved.id);
  assert.throws(() => issue(state, saved.id), /already out/i);
  assert.throws(() => apply(state, { type: 'removeCopy', id: saved.id }), /out with students/i);
});

/* ---------- what a student may see ---------- */

test('the catalogue carries no price, no supplier and no id', () => {
  const state = fresh();
  add(state);
  const view = catalogue(state);
  const book = view.books[0];
  assert.deepStrictEqual(Object.keys(book).sort(),
    ['author', 'available', 'category', 'code', 'copies', 'out', 'shelf', 'title']);
  assert.ok(!('cost' in book));
  assert.ok(!('supplier' in book));
  assert.ok(!('id' in book));
  const json = JSON.stringify(view);
  assert.ok(json.indexOf('Gupta Book Depot') === -1, 'the shop it was bought from is not in the student view');
  assert.ok(json.indexOf('250') === -1, 'the price is not in the student view');
});

test('the catalogue is in title order and says who has a copy and until when', () => {
  const state = fresh();
  add(state, { title: 'Zebra Tales', author: 'A. Writer', copies: 1 });
  const saved = add(state, { title: 'Apple Stories', author: 'B. Writer', copies: 2 });
  issue(state, saved.id, { studentName: 'Test Child', studentClass: '6', studentSection: 'C', dueDate: '2026-02-01' });

  const view = catalogue(state);
  assert.strictEqual(view.books[0].title, 'Apple Stories');
  assert.strictEqual(view.books[1].title, 'Zebra Tales');

  const apple = view.books[0];
  assert.strictEqual(apple.copies, 2);
  assert.strictEqual(apple.available, 1);
  assert.strictEqual(apple.out.length, 1);
  assert.strictEqual(apple.out[0].studentName, 'Test Child');
  assert.strictEqual(apple.out[0].studentClass, '6');
  assert.strictEqual(apple.out[0].studentSection, 'C');
  assert.strictEqual(apple.out[0].dueDate, '2026-02-01');
});

test('a copy taken back returns to the shelf in the catalogue', () => {
  const state = fresh();
  const saved = add(state, { copies: 1 });
  const issued = issue(state, saved.id);
  assert.strictEqual(catalogue(state).books[0].available, 0);
  apply(state, { type: 'returnIssue', id: issued.id });
  assert.strictEqual(catalogue(state).books[0].available, 1);
  assert.strictEqual(catalogue(state).books[0].out.length, 0);
});

test('a copy past its deadline is marked late in the catalogue', () => {
  const state = fresh();
  const saved = add(state, { copies: 1 });
  issue(state, saved.id, { issueDate: '2020-01-01', dueDate: '2020-01-15' });
  assert.strictEqual(catalogue(state).books[0].out[0].overdue, true);
});

/* ---------- the records file itself ---------- */

async function tempDir() {
  return await fsp.mkdtemp(path.join(os.tmpdir(), 'library-test-'));
}

test('the new fields, including the purchase date, survive a save and a reload', async () => {
  const dir = await tempDir();
  const file = path.join(dir, 'library-records.json');
  const store = new RecordsFile(file);

  const { state } = await store.mutate(Object.assign({ type: 'addBook' }, BOOK, { boughtOn: '2025-06-14' }));
  assert.strictEqual(state.books.length, 1);

  const again = await new RecordsFile(file).snapshot();
  assert.strictEqual(again.books[0].category, 'Story');
  assert.strictEqual(again.books[0].shelf, 'A-3');
  assert.strictEqual(again.books[0].cost, 250);
  assert.strictEqual(again.books[0].supplier, 'Gupta Book Depot');
  assert.strictEqual(again.books[0].boughtOn, '2025-06-14');
  await fsp.rm(dir, { recursive: true, force: true });
});

test('a records file from before this version opens unchanged and keeps its issues', async () => {
  const dir = await tempDir();
  const file = path.join(dir, 'library-records.json');
  const old = {
    version: 1,
    seq: 1,
    books: [{ id: 'b1', code: 'BK-0001', title: 'Old Book', author: 'Someone', copies: 2 }],
    issues: [{
      id: 'i1', bookId: 'b1', bookCode: 'BK-0001', bookTitle: 'Old Book',
      studentName: 'Test Student', studentClass: '7', studentSection: 'A',
      issueDate: '2025-05-02', dueDate: '2025-05-16', returnedAt: null
    }]
  };
  await fsp.writeFile(file, JSON.stringify(old, null, 2), 'utf8');

  const store = new RecordsFile(file);
  const view = await store.snapshot();
  assert.strictEqual(view.books.length, 1);
  assert.strictEqual(view.issues.length, 1);
  assert.strictEqual(catalogue(view).books[0].out[0].studentName, 'Test Student');

  // and the app can fix the missing shelf without disturbing anything else
  const after = await store.mutate({
    type: 'updateBook', id: 'b1', title: 'Old Book', author: 'Someone',
    category: 'Story', shelf: 'D-9', cost: '', supplier: ''
  });
  assert.strictEqual(after.state.books[0].shelf, 'D-9');
  assert.strictEqual(after.state.issues.length, 1);
  await fsp.rm(dir, { recursive: true, force: true });
});

test('moving the records to another folder keeps every new detail', async () => {
  const dir = await tempDir();
  const target = path.join(dir, 'shared', 'library-records.json');
  const state = fresh();
  add(state);
  const moved = await prepareFolder(target, state);
  assert.strictEqual(moved.outcome, 'copied');
  const onDisk = JSON.parse(await fsp.readFile(target, 'utf8'));
  assert.strictEqual(onDisk.books[0].shelf, 'A-3');
  assert.strictEqual(onDisk.books[0].category, 'Story');
  await fsp.rm(dir, { recursive: true, force: true });
});

test('an empty library is still an empty library', () => {
  const view = catalogue(EMPTY());
  assert.deepStrictEqual(view.books, []);
});
