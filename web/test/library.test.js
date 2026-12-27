import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  LibraryError, addBook, bookSummary, catalogue, importRecords, issueBook, listClasses,
  listIssues, listYears, readRecordsFile, returnIssue
} from '../lib/library.js';
import { query, withTransaction } from '../lib/db.js';
import { makeToken, readToken, roleFor } from '../lib/token.js';

const FILE = '/tmp/webstack/library-records.json';

async function emptyDatabase() {
  await query('delete from public.issues');
  await query('delete from public.books');
  await query("select setval('public.book_code_seq', 1, false)");
}

test('the login cookie cannot be edited or reused after it expires', () => {
  process.env.SESSION_SECRET = 'a'.repeat(32);
  const token = makeToken('teacher');
  assert.equal(readToken(token).role, 'teacher');

  const [payload, mac] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ role: 'teacher', exp: Date.now() + 1e9 })).toString('base64url');
  assert.equal(readToken(forged + '.' + mac), null, 'a changed payload must not verify');
  assert.equal(readToken(payload + '.' + mac.slice(0, -1) + 'x'), null, 'a changed signature must not verify');
  assert.equal(readToken(makeToken('teacher', Date.now() - 13 * 3600 * 1000)), null, 'an old token expires');
  assert.equal(readToken('nonsense'), null);
});

test('the two logins are separate, and a wrong password gets nothing', () => {
  process.env.STAFF_USER = 'BPS';
  process.env.STAFF_PASSWORD = 'LIB2026';
  process.env.STUDENT_USER = 'STUDENT';
  process.env.STUDENT_PASSWORD = 'LIB2026';
  assert.equal(roleFor('BPS', 'LIB2026'), 'teacher');
  assert.equal(roleFor('bps', 'LIB2026'), 'teacher');
  assert.equal(roleFor('STUDENT', 'LIB2026'), 'student');
  assert.equal(roleFor('BPS', 'wrong'), null);
  assert.equal(roleFor('STUDENT', 'wrong'), null);
  assert.equal(roleFor('', ''), null);
});

test('a records file is read without touching the database, and a bad one is refused', () => {
  const parsed = readRecordsFile(fs.readFileSync(FILE, 'utf8'));
  assert.equal(parsed.problems.length, 0);
  assert.equal(parsed.books.length, 8);
  assert.equal(parsed.issues.length, 11);

  assert.throws(() => readRecordsFile('{"books": []}'), LibraryError);
  assert.throws(() => readRecordsFile('not json'), LibraryError);

  const broken = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  broken.issues[0].dueDate = '2020-01-01';
  const bad = readRecordsFile(JSON.stringify(broken));
  assert.equal(bad.problems.length, 1);
  assert.match(bad.problems[0], /due before it was issued/);
});

test('the import copies the library in, and running it again changes nothing', async () => {
  await emptyDatabase();
  const parsed = readRecordsFile(fs.readFileSync(FILE, 'utf8'));

  const first = await importRecords(parsed, { mode: 'replace' });
  assert.deepEqual(
    { books: first.booksAdded, issues: first.issuesAdded },
    { books: 8, issues: 11 }
  );

  const again = await importRecords(readRecordsFile(fs.readFileSync(FILE, 'utf8')), { mode: 'merge' });
  assert.deepEqual(
    { books: again.booksAdded, issues: again.issuesAdded, skipped: again.issuesSkipped },
    { books: 0, issues: 0, skipped: 11 }
  );

  const counts = await query('select (select count(*) from books) b, (select count(*) from issues) i');
  assert.equal(Number(counts.rows[0].b), 8);
  assert.equal(Number(counts.rows[0].i), 11);

  // the codes came in as they were, and the next new book does not reuse one
  const codes = await query('select code from books order by code');
  assert.deepEqual(codes.rows.map((r) => r.code), ['BK-0001', 'BK-0002', 'BK-0003', 'BK-0004',
    'BK-0005', 'BK-0006', 'BK-0007', 'BK-0008']);
  const added = await addBook({ title: 'Nayi Kitab', author: 'Koi Lekhak', category: 'Story', shelf: 'E-1', copies: '1' });
  assert.equal(added.code, 'BK-0009');
});

test('the year and the class narrow together, and the counts follow them', async () => {
  await emptyDatabase();
  await importRecords(readRecordsFile(fs.readFileSync(FILE, 'utf8')), { mode: 'replace' });

  assert.deepEqual(await listYears(), ['2026', '2025']);
  assert.deepEqual(await listClasses(), ['7 · C', '8 · A', '8 · B', '9 · A', '9 · C', '10 · B', '11 · A']);

  const all = await listIssues();
  assert.equal(all.rows.length, 11);
  assert.deepEqual(all.counts, { out: 4, overdue: 5, returned: 2 });

  const y2026 = await listIssues({ year: '2026' });
  assert.equal(y2026.rows.length, 9);
  assert.deepEqual(y2026.counts, { out: 4, overdue: 3, returned: 2 });

  const y2025 = await listIssues({ year: '2025' });
  assert.deepEqual(y2025.counts, { out: 0, overdue: 2, returned: 0 });

  const both = await listIssues({ year: '2025', klass: '8 · B' });
  assert.equal(both.rows.length, 1);
  assert.equal(both.rows[0].student_name, 'Anaya Iyer');
  assert.equal(both.rows[0].status, 'overdue');
  assert.deepEqual(both.counts, { out: 0, overdue: 1, returned: 0 });

  const clsOnly = await listIssues({ klass: '8 · B' });
  assert.equal(clsOnly.rows.length, 2, 'that class across both years');

  const class10 = await listIssues({ year: '2026', klass: '10 · B' });
  assert.equal(class10.rows.length, 2);
  assert.deepEqual(class10.counts, { out: 0, overdue: 1, returned: 1 });

  const overdueOnly = await listIssues({ year: '2026', klass: '10 · B', status: 'overdue' });
  assert.equal(overdueOnly.rows.length, 1);
  assert.deepEqual(overdueOnly.counts, { out: 0, overdue: 1, returned: 1 },
    'the counts ignore the status chip, so the line always describes the year and class');

  const none = await listIssues({ year: '2026', klass: '7 · C', status: 'overdue' });
  assert.equal(none.rows.length, 0);
});

test('a copy cannot be issued twice, and taking it back frees it', async () => {
  await emptyDatabase();
  const book = await addBook({ title: 'Ek Hi Copy', author: 'Koi', category: 'Story', shelf: 'Z-1', copies: '1' });

  await issueBook({ bookId: book.id, studentName: 'Pehla Chhatra', studentClass: '8', studentSection: 'B', issueDate: '2026-12-01', dueDate: '2027-01-15' });
  await assert.rejects(
    () => issueBook({ bookId: book.id, studentName: 'Doosra Chhatra', studentClass: '8', studentSection: 'B', issueDate: '2026-12-02', dueDate: '2027-01-16' }),
    (err) => err instanceof LibraryError && /only copy/i.test(err.message)
  );

  const open = await listIssues({ status: 'out' });
  assert.equal(open.rows.length, 1);
  await returnIssue(open.rows[0].id);

  await issueBook({ bookId: book.id, studentName: 'Doosra Chhatra', studentClass: '8', studentSection: 'B', issueDate: '2026-12-03', dueDate: '2027-01-20' });
  const after = await listIssues({});
  assert.deepEqual(after.counts, { out: 1, overdue: 0, returned: 1 });
});

test('the student catalogue carries no names, only class and due date', async () => {
  await emptyDatabase();
  await importRecords(readRecordsFile(fs.readFileSync(FILE, 'utf8')), { mode: 'replace' });
  const books = await catalogue({});
  const borrowed = books.filter((b) => b.out.length);
  assert.ok(borrowed.length > 0);
  const text = JSON.stringify(books);
  assert.ok(!/Aarav|Diya|Kabir|Meera|Rohan|Sana|Ishaan|Tara|Vivaan|Anaya|Arjun/.test(text),
    'no student name may reach the student catalogue');
  assert.ok(borrowed[0].out[0].klass.includes('·'));

  const found = await catalogue({ q: 'bhoot' });
  assert.equal(found.length, 1);
  assert.equal(found[0].title, 'Bhootnath');
});

test('the books summary counts what is on the shelf now', async () => {
  await emptyDatabase();
  await importRecords(readRecordsFile(fs.readFileSync(FILE, 'utf8')), { mode: 'replace' });
  const summary = await bookSummary();
  assert.equal(summary.titles, 8);
  assert.equal(summary.copies, 27);
  assert.equal(summary.study, 2);
  assert.equal(summary.incomplete, 0);
});
