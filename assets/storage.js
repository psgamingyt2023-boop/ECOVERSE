/*
 * Storage layer for the library records app.
 *
 * Every screen talks to `LibraryStore` and nothing else. Where the data is
 * kept is decided here by which adapter is passed in, so the same screens run
 * on this browser's storage with nothing set up, or on a shared hosted
 * database when the constants below are filled in.
 *
 * Everything is async on purpose: the network adapter must not force the
 * screens to be rewritten, so the local adapter returns promises too.
 */
(function (global) {
  'use strict';

  var DB_KEY = 'banasthali.library.v1';

  /*
   * Shared database settings. Empty means "use this browser only".
   *
   * Fill in url and anonKey from the Supabase project, and the email and
   * password of the shared database account created in the dashboard. With the
   * login filled in, the page signs in and the database only answers signed-in
   * requests, so the anon key on its own gets nothing. Leave the login empty
   * and the page falls back to the anon key alone, which only works if the
   * database policies allow that (see supabase/schema.sql).
   *
   * The anon key is not a secret: it ships in a public page. The password is
   * the thing that protects the records, which is why it is the one that
   * should be changed if a copy of this page ever gets out.
   */
  var REMOTE = {
    url: 'https://yedmhdqpsusafxgbfzee.supabase.co',
    anonKey: 'sb_publishable_PkuTSaG0wIwFDmJc3-l9Hg_mE2eCIdq',
    login: { email: '', password: '' }
  };

  /* ---------- small helpers ---------- */

  function uid() {
    if (global.crypto && global.crypto.randomUUID) return global.crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function pad(n, width) {
    var s = String(n);
    while (s.length < width) s = '0' + s;
    return s;
  }

  // Dates are plain 'YYYY-MM-DD' strings in local time. String compare is
  // enough to order them, and it cannot drift across timezones the way a
  // Date object does.
  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1, 2) + '-' + pad(d.getDate(), 2);
  }

  function addDaysISO(iso, days) {
    var parts = iso.split('-');
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    d.setDate(d.getDate() + Number(days));
    return d.getFullYear() + '-' + pad(d.getMonth() + 1, 2) + '-' + pad(d.getDate(), 2);
  }

  function clean(value) {
    return String(value == null ? '' : value).trim().replace(/\s+/g, ' ');
  }

  function fail(message) {
    var err = new Error(message);
    err.userMessage = message;
    return err;
  }

  /* ---------- browser storage adapter ---------- */

  function LocalAdapter() {
    this.key = DB_KEY;
    this.kind = 'browser';
    this.assignsCodes = false;   // the app hands out BK- numbers itself
  }

  LocalAdapter.prototype.empty = function () {
    return { books: [], issues: [], seq: 0 };
  };

  LocalAdapter.prototype.read = function () {
    var raw;
    try {
      raw = global.localStorage.getItem(this.key);
    } catch (e) {
      throw fail('This browser is blocking local storage, so nothing can be saved.');
    }
    if (!raw) return this.empty();
    try {
      var parsed = JSON.parse(raw);
      return {
        books: Array.isArray(parsed.books) ? parsed.books : [],
        issues: Array.isArray(parsed.issues) ? parsed.issues : [],
        seq: typeof parsed.seq === 'number' ? parsed.seq : 0
      };
    } catch (e) {
      return this.empty();
    }
  };

  LocalAdapter.prototype.write = function (state) {
    try {
      global.localStorage.setItem(this.key, JSON.stringify(state));
    } catch (e) {
      throw fail('Could not save: this browser refused the write (storage may be full).');
    }
  };

  LocalAdapter.prototype.load = function () {
    return Promise.resolve(this.read());
  };

  LocalAdapter.prototype.save = function (state) {
    this.write(state);
    return Promise.resolve(state);
  };

  /* ---------- hosted database adapter ---------- */

  /*
   * Talks to a Supabase project over its REST API, which is plain HTTP: no
   * library, no build step. `load` returns the same { books, issues } document
   * the browser adapter returns; `save` compares that document with the one it
   * last read and sends only what changed, so two PCs adding books at the same
   * time do not overwrite each other.
   *
   * The database is the authority on two things: the BK- number of a new book
   * (handed out by a sequence) and whether a copy is free (enforced by a
   * trigger). Both are checked there, not here.
   */
  function SupabaseAdapter(config) {
    this.config = config || REMOTE;
    this.url = String(this.config.url || '').replace(/\/+$/, '');
    this.anonKey = this.config.anonKey || '';
    this.login = this.config.login || {};
    this.kind = 'shared';
    this.assignsCodes = true;
    this._token = null;
    this._tokenExpiry = 0;
    this._snapshot = null;
  }

  SupabaseAdapter.prototype.ready = function () {
    return !!(this.url && this.anonKey);
  };

  SupabaseAdapter.prototype._fetch = function (path, options) {
    var opts = options || {};
    return global.fetch(this.url + path, opts).then(function (response) {
      if (response.ok) {
        if (response.status === 204) return null;
        return response.text().then(function (text) {
          return text ? JSON.parse(text) : null;
        });
      }
      return response.text().then(function (text) {
        var detail = {};
        try { detail = JSON.parse(text); } catch (e) { detail = {}; }
        throw fail(describeDatabaseError(detail, response.status));
      });
    }, function () {
      throw fail('Could not reach the library database. Check the internet connection.');
    });
  };

  // Signs in once and reuses the token until it is close to expiring.
  SupabaseAdapter.prototype._auth = function () {
    var self = this;
    if (!this.login.email || !this.login.password) {
      return Promise.resolve(this.anonKey);   // policies decide what this may do
    }
    if (this._token && Date.now() < this._tokenExpiry - 30000) {
      return Promise.resolve(this._token);
    }
    return this._fetch('/auth/v1/token?grant_type=password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: this.anonKey },
      body: JSON.stringify({ email: this.login.email, password: this.login.password })
    }).catch(function (err) {
      if (err && /Could not reach/.test(err.userMessage || '')) throw err;
      throw fail('The library database refused the login. Check the database login in the app settings.');
    }).then(function (session) {
      if (!session || !session.access_token) throw fail('The library database refused the login.');
      self._token = session.access_token;
      self._tokenExpiry = Date.now() + ((session.expires_in || 3600) * 1000);
      return self._token;
    });
  };

  SupabaseAdapter.prototype._rest = function (path, options) {
    var self = this;
    return this._auth().then(function (token) {
      var opts = options || {};
      var headers = {
        apikey: self.anonKey,
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json'
      };
      if (opts.headers) {
        Object.keys(opts.headers).forEach(function (k) { headers[k] = opts.headers[k]; });
      }
      opts.headers = headers;
      return self._fetch('/rest/v1' + path, opts);
    });
  };

  function bookFromRow(row) {
    return {
      id: row.id,
      code: row.code,
      title: row.title,
      author: row.author,
      copies: row.copies,
      addedAt: row.created_at || null
    };
  }

  function issueFromRow(row) {
    return {
      id: row.id,
      bookId: row.book_id,
      studentName: row.student_name,
      studentClass: row.student_class,
      studentSection: row.student_section,
      issueDate: row.issue_date,
      dueDate: row.due_date,
      returnedAt: row.returned_on || null,
      createdAt: row.created_at || null
    };
  }

  SupabaseAdapter.prototype.load = function () {
    var self = this;
    return Promise.all([
      this._rest('/books?select=id,code,title,author,copies,created_at&order=code.asc'),
      this._rest('/issues?select=id,book_id,student_name,student_class,student_section,issue_date,due_date,returned_on,created_at&order=created_at.desc')
    ]).then(function (results) {
      var state = {
        books: (results[0] || []).map(bookFromRow),
        issues: (results[1] || []).map(issueFromRow),
        seq: 0
      };
      self._snapshot = snapshot(state);
      return state;
    });
  };

  function snapshot(state) {
    var books = {}, issues = {};
    state.books.forEach(function (b) {
      books[b.id] = { id: b.id, title: b.title, author: b.author, copies: b.copies };
    });
    state.issues.forEach(function (i) {
      issues[i.id] = { id: i.id, returnedAt: i.returnedAt || null };
    });
    return { books: books, issues: issues };
  }

  SupabaseAdapter.prototype.save = function (state) {
    var self = this;
    var before = this._snapshot || { books: {}, issues: {} };
    var work = [];

    state.books.forEach(function (book) {
      if (!before.books[book.id]) {
        work.push(self._rest('/books', {
          method: 'POST',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({
            id: book.id,
            title: book.title,
            author: book.author,
            copies: book.copies
          })
        }));
      }
    });

    Object.keys(before.books).forEach(function (id) {
      var still = state.books.filter(function (b) { return b.id === id; })[0];
      if (!still) work.push(self._rest('/books?id=eq.' + id, { method: 'DELETE' }));
    });

    state.issues.forEach(function (issue) {
      if (!before.issues[issue.id]) {
        work.push(self._rest('/issues', {
          method: 'POST',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({
            id: issue.id,
            book_id: issue.bookId,
            student_name: issue.studentName,
            student_class: issue.studentClass,
            student_section: issue.studentSection,
            issue_date: issue.issueDate,
            due_date: issue.dueDate,
            returned_on: issue.returnedAt || null
          })
        }));
      } else if ((before.issues[issue.id].returnedAt || null) !== (issue.returnedAt || null)) {
        work.push(self._rest('/issues?id=eq.' + issue.id, {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ returned_on: issue.returnedAt || null })
        }));
      }
    });

    if (!work.length) return Promise.resolve(state);

    return Promise.all(work).then(function () {
      return self.load();
    });
  };

  function describeDatabaseError(detail, status) {
    var message = (detail && detail.message) || '';
    var code = (detail && detail.code) || '';
    if (code === 'PGRST205' || /schema cache/i.test(message)) {
      return 'The library database is set up but empty. Run supabase/schema.sql in the Supabase SQL editor.';
    }
    if (code === 'PGRST301' || /invalid api key|no api key/i.test(message)) {
      return 'The library database rejected the key in the app settings.';
    }
    if (code === '23505' || (status === 409 && /unique/i.test(message))) {
      if (/title/i.test(message)) return 'That book is already saved. Add copies to it instead.';
      return 'That record already exists.';
    }
    if (code === '23503' || /foreign key/i.test(message)) {
      return 'That book has issue records against it, so it has to stay in the list.';
    }
    if (code === '23514') {
      return message || 'The database refused this: a rule on the records was broken.';
    }
    if (status === 409) return message || 'The database refused this change.';
    if (status === 401 || status === 403 || code === '42501') {
      return 'The library database refused the request. Check the database login in the app settings.';
    }
    if (message) return message;
    return 'The library database refused the request (' + status + ').';
  }

  /* ---------- store ---------- */

  function LibraryStore(adapter) {
    this.adapter = adapter;
    this._queue = Promise.resolve();
    this.isRemote = adapter.kind === 'shared';
  }

  // Mutations run one at a time so two fast clicks cannot read the same state
  // and then overwrite each other.
  LibraryStore.prototype._mutate = function (work) {
    var self = this;
    var run = this._queue.then(function () {
      return self.adapter.load().then(function (state) {
        var result = work(state);
        return self.adapter.save(state).then(function () {
          return result;
        });
      });
    });
    this._queue = run.then(function () {}, function () {});
    return run;
  };

  LibraryStore.prototype.load = function () {
    var self = this;
    return this._queue.then(function () { return self.adapter.load(); });
  };

  LibraryStore.prototype.activeIssueCount = function (state, bookId) {
    var n = 0;
    for (var i = 0; i < state.issues.length; i++) {
      var issue = state.issues[i];
      if (issue.bookId === bookId && !issue.returnedAt) n++;
    }
    return n;
  };

  // Books with how many copies are on the shelf right now.
  LibraryStore.prototype.listBooks = function () {
    var self = this;
    return this.load().then(function (state) {
      return state.books
        .slice()
        .sort(function (a, b) { return String(a.code).localeCompare(String(b.code)); })
        .map(function (book) {
          var out = self.activeIssueCount(state, book.id);
          return {
            id: book.id,
            code: book.code,
            title: book.title,
            author: book.author,
            copies: book.copies,
            onLoan: out,
            available: Math.max(0, book.copies - out),
            addedAt: book.addedAt
          };
        });
    });
  };

  LibraryStore.prototype.addBook = function (input) {
    var self = this;
    var title = clean(input.title);
    var author = clean(input.author);
    var copies = Math.floor(Number(input.copies));

    if (!title) return Promise.reject(fail('Enter the book title.'));
    if (!author) return Promise.reject(fail('Enter the author.'));
    if (!isFinite(copies) || copies < 1) return Promise.reject(fail('Copies must be 1 or more.'));

    return this._mutate(function (state) {
      var same = state.books.filter(function (b) {
        return clean(b.title).toLowerCase() === title.toLowerCase() &&
               clean(b.author).toLowerCase() === author.toLowerCase();
      })[0];
      if (same) throw fail('That book is already saved as ' + same.code + '. Add copies to it instead.');

      var book = {
        id: uid(),
        code: null,
        title: title,
        author: author,
        copies: copies,
        addedAt: new Date().toISOString()
      };
      if (!self.adapter.assignsCodes) {
        state.seq = (state.seq || 0) + 1;
        book.code = 'BK-' + pad(state.seq, 4);
      }
      state.books.push(book);
      return { id: book.id, code: book.code, title: book.title };
    }).then(function (saved) {
      if (!self.adapter.assignsCodes || saved.code) return saved;
      // The database handed out the book number; read it back.
      return self.load().then(function (state) {
        var found = state.books.filter(function (b) { return b.id === saved.id; })[0];
        return { id: saved.id, code: found ? found.code : '', title: saved.title };
      });
    });
  };

  LibraryStore.prototype.removeBook = function (bookId) {
    var self = this;
    return this._mutate(function (state) {
      var index = -1;
      for (var i = 0; i < state.books.length; i++) {
        if (state.books[i].id === bookId) { index = i; break; }
      }
      if (index === -1) throw fail('That book is no longer in the list.');
      if (self.activeIssueCount(state, bookId) > 0) {
        throw fail('This book is still out with a student. Take it back before removing it.');
      }
      var history = state.issues.filter(function (i) { return i.bookId === bookId; });
      if (history.length) {
        throw fail('This book has issue records against it, so it stays in the list.');
      }
      state.books.splice(index, 1);
      return { removed: true };
    });
  };

  // Search the saved books for the issue form. Title matches come first, then
  // author and book ID matches, so the obvious pick is always at the top.
  LibraryStore.prototype.searchBooks = function (term) {
    var q = clean(term).toLowerCase();
    return this.listBooks().then(function (books) {
      if (!q) return books.slice(0, 8);
      var scored = [];
      books.forEach(function (book) {
        var title = String(book.title).toLowerCase();
        var author = String(book.author).toLowerCase();
        var code = String(book.code).toLowerCase();
        var score = -1;
        if (title === q) score = 0;
        else if (title.indexOf(q) === 0) score = 1;
        else if (title.indexOf(q) > -1) score = 2;
        else if (author.indexOf(q) === 0) score = 3;
        else if (author.indexOf(q) > -1) score = 4;
        else if (code.indexOf(q) > -1) score = 5;
        if (score > -1) scored.push({ score: score, book: book });
      });
      scored.sort(function (a, b) {
        if (a.score !== b.score) return a.score - b.score;
        return String(a.book.title).localeCompare(String(b.book.title));
      });
      return scored.slice(0, 8).map(function (row) { return row.book; });
    });
  };

  LibraryStore.prototype.listIssues = function () {
    return this.load().then(function (state) {
      var today = todayISO();
      return state.issues
        .slice()
        .sort(function (a, b) {
          if (a.issueDate !== b.issueDate) return a.issueDate < b.issueDate ? 1 : -1;
          return String(a.createdAt || '') < String(b.createdAt || '') ? 1 : -1;
        })
        .map(function (issue) {
          var status;
          if (issue.returnedAt) status = 'returned';
          else if (issue.dueDate < today) status = 'overdue';
          else status = 'out';
          var book = state.books.filter(function (b) { return b.id === issue.bookId; })[0];
          return {
            id: issue.id,
            bookId: issue.bookId,
            bookCode: (book && book.code) || issue.bookCode || '',
            bookTitle: (book && book.title) || issue.bookTitle || 'Unknown book',
            studentName: issue.studentName,
            studentClass: issue.studentClass,
            studentSection: issue.studentSection,
            issueDate: issue.issueDate,
            dueDate: issue.dueDate,
            returnedAt: issue.returnedAt || null,
            status: status
          };
        });
    });
  };

  LibraryStore.prototype.issueBook = function (input) {
    var self = this;
    var studentName = clean(input.studentName);
    var studentClass = clean(input.studentClass);
    var studentSection = clean(input.studentSection);
    var issueDate = clean(input.issueDate);
    var dueDate = clean(input.dueDate);

    if (!input.bookId) return Promise.reject(fail('Pick the book from the list.'));
    if (!studentName) return Promise.reject(fail('Enter the student name.'));
    if (!studentClass) return Promise.reject(fail('Enter the class.'));
    if (!studentSection) return Promise.reject(fail('Enter the section.'));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) return Promise.reject(fail('Enter the issue date.'));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return Promise.reject(fail('Enter the return deadline.'));
    if (dueDate < issueDate) return Promise.reject(fail('The return deadline cannot be before the issue date.'));

    return this._mutate(function (state) {
      var book = state.books.filter(function (b) { return b.id === input.bookId; })[0];
      if (!book) throw fail('That book is no longer in the list.');
      var out = self.activeIssueCount(state, book.id);
      if (out >= book.copies) {
        throw fail(book.copies === 1
          ? 'The only copy of ' + book.title + ' is already out.'
          : 'All ' + book.copies + ' copies of ' + book.title + ' are already out.');
      }
      var issue = {
        id: uid(),
        bookId: book.id,
        bookCode: book.code,
        bookTitle: book.title,
        studentName: studentName,
        studentClass: studentClass,
        studentSection: studentSection,
        issueDate: issueDate,
        dueDate: dueDate,
        returnedAt: null,
        createdAt: new Date().toISOString()
      };
      state.issues.push(issue);
      return { id: issue.id, bookTitle: book.title, dueDate: dueDate };
    });
  };

  LibraryStore.prototype.returnIssue = function (issueId) {
    return this._mutate(function (state) {
      var issue = state.issues.filter(function (i) { return i.id === issueId; })[0];
      if (!issue) throw fail('That record is no longer there.');
      if (issue.returnedAt) return { already: true };
      issue.returnedAt = todayISO();
      return { returned: true };
    });
  };

  /* ---------- wiring ---------- */

  // The one line that decides where records live: a configured database is
  // used when its settings are filled in, otherwise this browser.
  function createLibraryStore() {
    var remote = new SupabaseAdapter(REMOTE);
    if (remote.ready()) return new LibraryStore(remote);
    return new LibraryStore(new LocalAdapter());
  }

  global.Library = {
    createStore: createLibraryStore,
    LibraryStore: LibraryStore,
    LocalAdapter: LocalAdapter,
    SupabaseAdapter: SupabaseAdapter,
    remoteConfig: REMOTE,
    todayISO: todayISO,
    addDaysISO: addDaysISO
  };
})(window);
