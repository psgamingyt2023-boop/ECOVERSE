import { query, withTransaction } from './db.js';
import { CLASS_SEP, TYPES, classKey } from './constants.js';

/*
 * Everything the screens ask the database, in one place, so the rules that
 * matter (a copy cannot be issued twice, a record's year comes from its issue
 * date) live in one file instead of being repeated in every page.
 */

export { CLASS_SEP, TYPES, classKey };

export class LibraryError extends Error {}

export function fail(message) {
  throw new LibraryError(message);
}

export function yearOf(iso) {
  return String(iso || '').slice(0, 4);
}

/* ---------------------------------------------------------------- books */

function cleanText(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
}

function readCost(value) {
  if (value === '' || value === null || value === undefined) return null;
  const n = Number(String(value).replace(/[^0-9.]/g, ''));
  if (!isFinite(n) || n < 0) fail('The cost must be a number, or left blank.');
  if (n > 9_999_999) fail('That cost looks too large.');
  return Math.round(n * 100) / 100;
}

function readDate(value, message) {
  const text = String(value || '').trim();
  if (!text) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) fail(message);
  return text;
}

export async function listBooks() {
  const { rows } = await query(
    `select id, code, title, author, category, shelf, cost, supplier,
            to_char(bought_on, 'YYYY-MM-DD') as bought_on,
            copies, on_loan, available
       from public.books_with_availability
      order by code`
  );
  return rows.map((row) => ({
    ...row,
    cost: row.cost === null ? null : Number(row.cost),
    boughtOn: row.bought_on || ''
  }));
}

export async function addBook(input) {
  const title = cleanText(input.title);
  const author = cleanText(input.author);
  const category = cleanText(input.category);
  const shelf = cleanText(input.shelf);
  const supplier = cleanText(input.supplier);
  const copies = Math.floor(Number(input.copies));

  if (!title) fail('Enter the book title.');
  if (title.length > 200) fail('That title is too long.');
  if (!author) fail('Enter the author.');
  if (!category) fail('Enter the type of book.');
  if (!shelf) fail('Enter the shelf number.');
  if (!isFinite(copies)) fail('Enter how many copies the library has.');
  if (copies < 1) fail('Copies must be 1 or more.');
  if (copies > 999) fail('Copies cannot be more than 999.');

  const cost = readCost(input.cost);
  const boughtOn = readDate(input.boughtOn, 'Enter the purchase date as a date, or leave it blank.');

  try {
    const { rows } = await query(
      `insert into public.books (title, author, category, shelf, cost, supplier, bought_on, copies)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       returning id, code, title`,
      [title, author, category, shelf, cost, supplier, boughtOn, copies]
    );
    return rows[0];
  } catch (err) {
    if (err.code === '23505') {
      fail('That book is already saved. Use the copies button on its row to add another copy.');
    }
    throw err;
  }
}

export async function addCopy(id) {
  const { rows } = await query(
    `update public.books set copies = copies + 1
      where id = $1 and copies < 999
      returning code, copies`,
    [id]
  );
  if (!rows[0]) fail('That book cannot take another copy.');
  return rows[0];
}

export async function removeCopy(id) {
  const { rows } = await query(
    `update public.books set copies = copies - 1
      where id = $1 and copies > 1
        and copies > (select count(*) from public.issues i where i.book_id = $1 and i.returned_on is null)
      returning code, copies`,
    [id]
  );
  if (!rows[0]) fail('The copies that are out cannot be written off.');
  return rows[0];
}

/* --------------------------------------------------------------- issues */

async function filterParts({ year, klass }) {
  const where = [];
  const params = [];
  if (year && year !== 'all') {
    params.push(Number(year));
    where.push(`extract(year from i.issue_date)::int = $${params.length}`);
  }
  if (klass && klass !== 'all') {
    params.push(klass);
    where.push(`(i.student_class || '${CLASS_SEP}' || i.student_section) = $${params.length}`);
  }
  return { where: where.length ? 'where ' + where.join(' and ') : '', params };
}

export async function listYears() {
  const { rows } = await query(
    `select distinct extract(year from issue_date)::int as year
       from public.issues order by year desc`
  );
  return rows.map((row) => String(row.year));
}

export async function listClasses() {
  const { rows } = await query(
    `select student_class, student_section
       from public.issues
      group by student_class, student_section
      order by (case when student_class ~ '^[0-9]+$' then student_class::int end) nulls last,
               student_class, student_section`
  );
  return rows.map((row) => classKey(row.student_class, row.student_section));
}

/*
 * The Records screen. The year and the class narrow together, the counts are
 * taken from the same narrowed set, and the status chip only ever hides rows
 * from what is already on screen, never from the counts.
 */
export async function listIssues({ year = 'all', klass = 'all', status = 'all' } = {}) {
  const { where, params } = await filterParts({ year, klass });

  const countQuery = query(
    `select
       count(*) filter (where i.returned_on is null and i.due_date >= current_date) as out,
       count(*) filter (where i.returned_on is null and i.due_date <  current_date) as overdue,
       count(*) filter (where i.returned_on is not null)                       as returned
     from public.issues i ${where}`,
    params
  );

  const rowParams = params.slice();
  let rowWhere = where;
  if (status && status !== 'all') {
    rowParams.push(status);
    const clause = `case when i.returned_on is not null then 'returned'
                          when i.due_date < current_date then 'overdue' else 'out' end = $${rowParams.length}`;
    rowWhere = (where ? where + ' and ' : 'where ') + clause;
  }

  const rowsQuery = query(
    `select i.id, i.student_name, i.student_class, i.student_section,
            to_char(i.issue_date, 'YYYY-MM-DD')  as issue_date,
            to_char(i.due_date, 'YYYY-MM-DD')    as due_date,
            to_char(i.returned_on, 'YYYY-MM-DD') as returned_on,
            b.code, b.title, b.shelf,
            case when i.returned_on is not null then 'returned'
                 when i.due_date < current_date then 'overdue' else 'out' end as status,
            case when i.returned_on is null and i.due_date < current_date
                 then current_date - i.due_date else 0 end as days_late
       from public.issues i
       join public.books b on b.id = i.book_id
       ${rowWhere}
      order by i.issue_date desc, i.id`,
    rowParams
  );

  const [counts, rows] = await Promise.all([countQuery, rowsQuery]);
  const c = counts.rows[0] || {};

  return {
    counts: {
      out: Number(c.out || 0),
      overdue: Number(c.overdue || 0),
      returned: Number(c.returned || 0)
    },
    rows: rows.rows.map((row) => ({
      ...row,
      issueDate: row.issue_date,
      dueDate: row.due_date,
      returnedOn: row.returned_on || '',
      daysLate: Number(row.days_late || 0),
      klass: classKey(row.student_class, row.student_section)
    }))
  };
}

export async function booksForIssue() {
  const { rows } = await query(
    `select id, code, title, author, shelf, copies, available
       from public.books_with_availability
      where available > 0
      order by title, code`
  );
  return rows;
}

export async function issueBook(input) {
  const studentName = cleanText(input.studentName);
  const studentClass = cleanText(input.studentClass);
  const studentSection = cleanText(input.studentSection);
  const issueDate = String(input.issueDate || '').trim();
  const dueDate = String(input.dueDate || '').trim();

  if (!input.bookId) fail('Pick the book from the list.');
  if (!studentName) fail('Enter the student name.');
  if (!studentClass) fail('Enter the class.');
  if (!studentSection) fail('Enter the section.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) fail('Enter the issue date.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) fail('Enter the return deadline.');
  if (dueDate < issueDate) fail('The return deadline cannot be before the issue date.');

  try {
    const { rows } = await query(
      `insert into public.issues
         (book_id, student_name, student_class, student_section, issue_date, due_date)
       values ($1, $2, $3, $4, $5, $6)
       returning id`,
      [input.bookId, studentName, studentClass, studentSection, issueDate, dueDate]
    );
    return rows[0];
  } catch (err) {
    if (err.code === '23514' || err.code === 'P0001') fail(err.message);
    if (err.code === '23503') fail('That book is no longer in the list.');
    throw err;
  }
}

export async function returnIssue(id) {
  const { rows } = await query(
    `update public.issues set returned_on = current_date
      where id = $1 and returned_on is null
      returning id`,
    [id]
  );
  return Boolean(rows[0]);
}

/* ------------------------------------------------------------ catalogue */

export async function catalogue({ q = '', availableOnly = false } = {}) {
  const term = String(q || '').trim();
  const params = [];
  let where = '';
  if (term) {
    params.push('%' + term.replace(/[%_]/g, '') + '%');
    where = `where (b.title ilike $1 or b.author ilike $1 or b.shelf ilike $1 or b.category ilike $1 or b.code ilike $1)`;
  }
  if (availableOnly) {
    where = (where ? where + ' and ' : 'where ') + 'b.available > 0';
  }

  const { rows } = await query(
    `select b.id, b.code, b.title, b.author, b.category, b.shelf, b.copies, b.available,
            coalesce((
              select json_agg(json_build_object(
                       'klass', i.student_class || '${CLASS_SEP}' || i.student_section,
                       'due', to_char(i.due_date, 'YYYY-MM-DD'),
                       'overdue', i.due_date < current_date)
                     order by i.due_date)
                from public.issues i
               where i.book_id = b.id and i.returned_on is null
            ), '[]'::json) as out
       from public.books_with_availability b
       ${where}
      order by b.title, b.code
      limit 500`,
    params
  );

  return rows.map((row) => ({ ...row, out: row.out || [] }));
}

/* -------------------------------------------------------------- summary */

export async function bookSummary() {
  const { rows } = await query(
    `select
       count(*)                                                        as titles,
       coalesce(sum(copies), 0)                                        as copies,
       coalesce(sum(on_loan), 0)                                       as out,
       coalesce(sum(available), 0)                                     as available,
       count(*) filter (where category = 'Study material')             as study,
       count(*) filter (where category = '' or shelf = '')             as incomplete
     from public.books_with_availability`
  );
  const row = rows[0] || {};
  return {
    titles: Number(row.titles || 0),
    copies: Number(row.copies || 0),
    out: Number(row.out || 0),
    available: Number(row.available || 0),
    study: Number(row.study || 0),
    incomplete: Number(row.incomplete || 0)
  };
}

/* --------------------------------------------------------------- import */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/*
 * Read the desktop app's records file (library-records.json) and say what it
 * holds before anything is written. Nothing here touches the database.
 */
export function readRecordsFile(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    fail('That file is not the records file. Choose library-records.json.');
  }
  if (!data || !Array.isArray(data.books) || !Array.isArray(data.issues)) {
    fail('That file is not the records file. Choose library-records.json.');
  }

  const problems = [];
  const books = [];
  const seenCodes = new Set();

  data.books.forEach((raw, index) => {
    const title = cleanText(raw.title);
    const author = cleanText(raw.author);
    const code = cleanText(raw.code);
    const copies = Math.floor(Number(raw.copies));
    if (!title || !author) {
      problems.push(`Book ${index + 1} has no title or no author, so it cannot be imported.`);
      return;
    }
    if (!code || seenCodes.has(code)) {
      problems.push(`Book ${index + 1} (${title}) has no book number, or a number used twice.`);
      return;
    }
    if (!isFinite(copies) || copies < 1) {
      problems.push(`Book ${index + 1} (${title}) has no usable copy count.`);
      return;
    }
    seenCodes.add(code);
    books.push({
      oldId: String(raw.id || ''),
      code,
      title,
      author,
      category: cleanText(raw.category),
      shelf: cleanText(raw.shelf),
      cost: raw.cost === '' || raw.cost === null || raw.cost === undefined ? null : Number(raw.cost),
      supplier: cleanText(raw.supplier),
      boughtOn: ISO_DATE.test(String(raw.boughtOn || '')) ? String(raw.boughtOn) : null,
      copies
    });
  });

  const issues = [];
  data.issues.forEach((raw, index) => {
    const studentName = cleanText(raw.studentName);
    const studentClass = cleanText(raw.studentClass);
    const studentSection = cleanText(raw.studentSection);
    const issueDate = String(raw.issueDate || '').slice(0, 10);
    const dueDate = String(raw.dueDate || '').slice(0, 10);
    const returnedOn = raw.returnedAt ? String(raw.returnedAt).slice(0, 10) : null;

    if (!studentName) {
      problems.push(`Record ${index + 1} has no student name, so it cannot be imported.`);
      return;
    }
    if (!studentClass || !studentSection) {
      problems.push(`Record ${index + 1} (${studentName}) has no class or no section.`);
      return;
    }
    if (!ISO_DATE.test(issueDate) || !ISO_DATE.test(dueDate)) {
      problems.push(`Record ${index + 1} (${studentName}) has no usable issue or deadline date.`);
      return;
    }
    if (dueDate < issueDate) {
      problems.push(`Record ${index + 1} (${studentName}) is due before it was issued.`);
      return;
    }
    if (returnedOn && !ISO_DATE.test(returnedOn)) {
      problems.push(`Record ${index + 1} (${studentName}) has an unreadable return date.`);
      return;
    }
    issues.push({
      oldBookId: String(raw.bookId || ''),
      bookCode: cleanText(raw.bookCode),
      studentName,
      studentClass,
      studentSection,
      issueDate,
      dueDate,
      returnedOn
    });
  });

  return { books, issues, problems, declared: { books: data.books.length, issues: data.issues.length } };
}

/*
 * Write a read records file into the database.
 *
 *  replace — the database is emptied first, so the site starts as an exact copy
 *            of the file. This is the import for a first setup.
 *  merge   — books whose number is already here are kept, and a record that is
 *            already here (same student, class, section, book and issue date)
 *            is skipped. Running the same import twice changes nothing.
 */
export async function importRecords(parsed, { mode = 'replace' } = {}) {
  if (parsed.problems.length) {
    fail('Fix these first: ' + parsed.problems.slice(0, 5).join(' '));
  }

  return withTransaction(async (client) => {
    if (mode === 'replace') {
      await client.query('delete from public.issues');
      await client.query('delete from public.books');
    }

    const byCode = new Map();
    const byOldId = new Map();

    const existing = await client.query('select id, code from public.books');
    existing.rows.forEach((row) => byCode.set(row.code, row.id));

    let booksAdded = 0;
    let booksKept = 0;

    for (const book of parsed.books) {
      let id = byCode.get(book.code);
      if (id) {
        booksKept += 1;
      } else {
        const inserted = await client.query(
          `insert into public.books (code, title, author, category, shelf, cost, supplier, bought_on, copies)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           returning id`,
          [book.code, book.title, book.author, book.category, book.shelf,
            book.cost, book.supplier, book.boughtOn, book.copies]
        );
        id = inserted.rows[0].id;
        byCode.set(book.code, id);
        booksAdded += 1;
      }
      if (book.oldId) byOldId.set(book.oldId, id);
    }

    const codeToId = new Map();
    parsed.books.forEach((book) => codeToId.set(book.code, byCode.get(book.code)));

    let issuesAdded = 0;
    let issuesSkipped = 0;
    let issuesUnmatched = 0;

    for (const issue of parsed.issues) {
      const bookId = byOldId.get(issue.oldBookId) || codeToId.get(issue.bookCode);
      if (!bookId) {
        issuesUnmatched += 1;
        continue;
      }

      const duplicate = await client.query(
        `select 1 from public.issues
          where book_id = $1 and student_name = $2 and student_class = $3
            and student_section = $4 and issue_date = $5
          limit 1`,
        [bookId, issue.studentName, issue.studentClass, issue.studentSection, issue.issueDate]
      );
      if (duplicate.rowCount) {
        issuesSkipped += 1;
        continue;
      }

      await client.query(
        `insert into public.issues
           (book_id, student_name, student_class, student_section, issue_date, due_date, returned_on)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [bookId, issue.studentName, issue.studentClass, issue.studentSection,
          issue.issueDate, issue.dueDate, issue.returnedOn]
      );
      issuesAdded += 1;
    }

    // New books added from here on must not reuse a number the import brought in.
    await client.query(
      `select setval('public.book_code_seq',
         greatest(coalesce(max(nullif(regexp_replace(code, '\\D', '', 'g'), '')::int), 0), 1),
         coalesce(max(nullif(regexp_replace(code, '\\D', '', 'g'), '')::int), 0) > 0)
       from public.books`
    );

    return { mode, booksAdded, booksKept, issuesAdded, issuesSkipped, issuesUnmatched };
  });
}
