'use strict';

/*
 * The records, in a Postgres database instead of a file.
 *
 * Same interface as the file store (`snapshot` and `mutate`), so the window
 * cannot tell which one it is talking to. Used when the school picks the online
 * database instead of a shared folder.
 *
 * The rules themselves are the ones in store.js: a change is applied to the
 * records in memory with exactly the same checks and the same messages, then
 * written back inside one transaction. A transaction-scoped advisory lock means
 * two PCs saving at the same moment queue up instead of colliding, which is the
 * database's version of the lock file.
 */

const { Pool } = require('pg');
const { apply } = require('./store');

const LOCK_KEY = 918273;   // arbitrary but fixed: one lock for the library

const SCHEMA = `
create sequence if not exists book_code_seq;

create table if not exists books (
  id          uuid primary key,
  code        text not null unique,
  title       text not null,
  author      text not null,
  copies      integer not null check (copies between 1 and 999),
  added_at    timestamptz not null default now()
);

create unique index if not exists books_title_author_unique
  on books (lower(btrim(title)), lower(btrim(author)));

create table if not exists issues (
  id              uuid primary key,
  book_id         uuid not null references books (id) on delete restrict,
  student_name    text not null,
  student_class   text not null,
  student_section text not null,
  issue_date      date not null,
  due_date        date not null,
  returned_on     date,
  created_at      timestamptz not null default now()
);

create index if not exists issues_open_by_book on issues (book_id) where returned_on is null;

-- Supabase hands the public "anon" and "authenticated" roles access to new
-- tables by default. The school's publishable key is in the web page source, so
-- leaving that open would let anyone read or write the library. The app signs in
-- to the database as its owner, which is unaffected; everyone else is shut out.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'alter table books enable row level security';
    execute 'alter table issues enable row level security';
    execute 'revoke all on table books, issues from anon, authenticated';
    execute 'revoke all on sequence book_code_seq from anon, authenticated';
  end if;
end $$;
`;

function fail(message) {
  const err = new Error(message);
  err.userMessage = message;
  return err;
}

function mapDatabaseError(err) {
  const code = err && err.code;
  const message = String((err && err.message) || '');
  if (code === '23505') {
    if (/title|author/i.test(message)) return fail('That book is already saved. Add copies to it instead.');
    return fail('That record already exists.');
  }
  if (code === '23503') return fail('That book has issue records against it, so it has to stay in the list.');
  if (code === '23514') return fail(message || 'The database refused this change.');
  if (code === '28P01' || code === '28000') return fail('The database refused the password. Check it in Settings.');
  if (code === 'ENOTFOUND' || code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || /timeout/i.test(message)) {
    return fail('Could not reach the library database. Check the internet connection and the host in Settings.');
  }
  return fail(message || 'The library database refused that.');
}

function toDate(value) {
  if (!value) return null;
  if (value instanceof Date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  return String(value).slice(0, 10);
}

class CloudRecords {
  constructor(settings) {
    this.settings = settings || {};
    const ssl = this.settings.ssl === false ? false : { rejectUnauthorized: false };
    this.pool = new Pool({
      host: this.settings.host,
      port: Number(this.settings.port || 5432),
      database: this.settings.database || 'postgres',
      user: this.settings.user,
      password: this.settings.password,
      ssl,
      max: 4,
      connectionTimeoutMillis: 15000
    });
    this.pool.on('error', () => { /* a dropped idle connection must not take the app down */ });
    this._schemaReady = false;
  }

  async ready() {
    if (!this._schemaReady) {
      await this.pool.query(SCHEMA);
      this._schemaReady = true;
    }
    return true;
  }

  async _load(client) {
    const books = await client.query('select id, code, title, author, copies, added_at from books order by code asc');
    const issues = await client.query(
      'select id, book_id, student_name, student_class, student_section, issue_date, due_date, returned_on, created_at from issues order by created_at desc'
    );
    return {
      version: 1,
      seq: 0,
      books: books.rows.map((r) => ({
        id: r.id,
        code: r.code,
        title: r.title,
        author: r.author,
        copies: r.copies,
        addedAt: r.added_at ? new Date(r.added_at).toISOString() : null
      })),
      issues: issues.rows.map((r) => ({
        id: r.id,
        bookId: r.book_id,
        studentName: r.student_name,
        studentClass: r.student_class,
        studentSection: r.student_section,
        issueDate: toDate(r.issue_date),
        dueDate: toDate(r.due_date),
        returnedAt: toDate(r.returned_on),
        createdAt: r.created_at ? new Date(r.created_at).toISOString() : null
      }))
    };
  }

  async snapshot() {
    await this.ready();
    const client = await this.pool.connect();
    try {
      return await this._load(client);
    } catch (err) {
      throw mapDatabaseError(err);
    } finally {
      client.release();
    }
  }

  async mutate(op) {
    await this.ready();
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      await client.query('select pg_advisory_xact_lock($1)', [LOCK_KEY]);

      const before = await this._load(client);
      const state = JSON.parse(JSON.stringify(before));
      const result = apply(state, op);

      // books added
      for (const book of state.books) {
        if (before.books.some((b) => b.id === book.id)) continue;
        const code = await client.query("select 'BK-' || lpad(nextval('book_code_seq')::text, 4, '0') as code");
        book.code = code.rows[0].code;
        await client.query(
          'insert into books (id, code, title, author, copies) values ($1,$2,$3,$4,$5)',
          [book.id, book.code, book.title, book.author, book.copies]
        );
        if (op.type === 'addBook' && result.id === book.id) result.code = book.code;
      }
      // books removed
      for (const old of before.books) {
        if (state.books.some((b) => b.id === old.id)) continue;
        await client.query('delete from books where id = $1', [old.id]);
      }
      // issues added
      for (const issue of state.issues) {
        if (before.issues.some((i) => i.id === issue.id)) continue;
        await client.query(
          `insert into issues (id, book_id, student_name, student_class, student_section, issue_date, due_date, returned_on)
           values ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [issue.id, issue.bookId, issue.studentName, issue.studentClass, issue.studentSection,
           issue.issueDate, issue.dueDate, issue.returnedAt]
        );
      }
      // issues returned
      for (const issue of state.issues) {
        const old = before.issues.find((i) => i.id === issue.id);
        if (!old) continue;
        if ((old.returnedAt || null) !== (issue.returnedAt || null)) {
          await client.query('update issues set returned_on = $2 where id = $1', [issue.id, issue.returnedAt]);
        }
      }

      await client.query('commit');
      return { state, result };
    } catch (err) {
      try { await client.query('rollback'); } catch (e) { /* the connection may already be gone */ }
      throw mapDatabaseError(err);
    } finally {
      client.release();
    }
  }

  async close() {
    try { await this.pool.end(); } catch (e) { /* already closed */ }
  }
}

module.exports = { CloudRecords, mapDatabaseError };
