/*
 * Storage layer for the library records app.
 *
 * Every screen talks to `LibraryStore` and nothing else. Where the data is
 * kept is decided here by which adapter is passed in, so moving from this
 * browser's storage to a hosted database later means writing one adapter
 * (the shape is laid out at the bottom of this file) and changing the single
 * line that builds the store. No screen code changes.
 *
 * Everything is async on purpose: a network adapter must not force the
 * screens to be rewritten, so the local adapter returns promises too.
 */
(function (global) {
  'use strict';

  var DB_KEY = 'banasthali.library.v1';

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

  /* ---------- adapters ---------- */

  // Browser storage. This is what the app uses today: no account, no key.
  function LocalAdapter() {
    this.key = DB_KEY;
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
    var state = this.read();
    return Promise.resolve(state);
  };

  LocalAdapter.prototype.save = function (state) {
    this.write(state);
    return Promise.resolve(state);
  };

  /*
   * Hosted database adapter: left unconfigured on purpose.
   *
   * The shape below is what a shared-across-devices store has to provide:
   * load() and save() over the same { books, issues, seq } document. To turn
   * it on, fill in REMOTE below and put it in place of LocalAdapter in
   * `createLibraryStore`. It is not wired up, and no key or account is asked
   * for anywhere in the app, because whether the records must be shared
   * across devices has not been decided.
   */
  var REMOTE = {
    url: '',        // e.g. 'https://<project>.supabase.co'
    anonKey: '',    // publishable key only; never a service key
    booksTable: 'books',
    issuesTable: 'issues'
  };

  function RemoteAdapter(config) {
    this.config = config || REMOTE;
    this.ready = !!(this.config.url && this.config.anonKey);
  }

  RemoteAdapter.prototype.load = function () {
    return Promise.reject(fail('The shared database is not set up yet. Records are saved in this browser.'));
  };

  RemoteAdapter.prototype.save = function () {
    return Promise.reject(fail('The shared database is not set up yet. Records are saved in this browser.'));
  };

  /* ---------- store ---------- */

  function LibraryStore(adapter) {
    this.adapter = adapter;
    this._queue = Promise.resolve();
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
        .sort(function (a, b) { return a.seq - b.seq; })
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
        return b.title.toLowerCase() === title.toLowerCase() &&
               b.author.toLowerCase() === author.toLowerCase();
      })[0];
      if (same) throw fail('That book is already saved as ' + same.code + '. Add copies to it instead.');

      state.seq = (state.seq || 0) + 1;
      var book = {
        id: uid(),
        code: 'BK-' + pad(state.seq, 4),
        title: title,
        author: author,
        copies: copies,
        addedAt: new Date().toISOString()
      };
      state.books.push(book);
      return { id: book.id, code: book.code, title: book.title };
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
        var title = book.title.toLowerCase();
        var author = book.author.toLowerCase();
        var code = book.code.toLowerCase();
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
        return a.book.title.localeCompare(b.book.title);
      });
      return scored.slice(0, 8).map(function (row) { return row.book; });
    });
  };

  LibraryStore.prototype.listIssues = function () {
    var self = this;
    return this.load().then(function (state) {
      var today = todayISO();
      return state.issues
        .slice()
        .sort(function (a, b) {
          if (a.issueDate !== b.issueDate) return a.issueDate < b.issueDate ? 1 : -1;
          return (a.createdAt || '') < (b.createdAt || '') ? 1 : -1;
        })
        .map(function (issue) {
          var status;
          if (issue.returnedAt) status = 'returned';
          else if (issue.dueDate < today) status = 'overdue';
          else status = 'out';
          return {
            id: issue.id,
            bookId: issue.bookId,
            bookCode: issue.bookCode,
            bookTitle: issue.bookTitle,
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
        throw fail('All ' + book.copies + ' ' + (book.copies === 1 ? 'copy' : 'copies') +
                   ' of ' + book.title + ' are already out.');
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

  // The one line that decides where records live.
  function createLibraryStore() {
    return new LibraryStore(new LocalAdapter());
  }

  global.Library = {
    createStore: createLibraryStore,
    LibraryStore: LibraryStore,
    LocalAdapter: LocalAdapter,
    RemoteAdapter: RemoteAdapter,
    remoteConfig: REMOTE,
    todayISO: todayISO,
    addDaysISO: addDaysISO
  };
})(window);
