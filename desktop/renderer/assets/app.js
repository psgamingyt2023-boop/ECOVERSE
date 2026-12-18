/*
 * Screens for the library records app. All data goes through Library.createStore();
 * nothing here touches localStorage or the network directly.
 */
(function (global) {
  'use strict';

  var store = global.Library.createStore();

  var el = {};
  var state = {
    books: [],
    issues: [],
    selectedBook: null,   // { id, code, title, author, available }
    options: [],
    activeOption: -1,
    filter: 'all',
    searchToken: 0
  };

  function $(id) { return document.getElementById(id); }

  function show(node, visible) {
    if (visible) node.removeAttribute('hidden');
    else node.setAttribute('hidden', '');
  }

  function message(node, text, ok) {
    node.textContent = text || '';
    node.classList.toggle('ok', !!ok);
  }

  function errorText(err) {
    return (err && (err.userMessage || err.message)) || 'Something went wrong.';
  }

  function formatDate(iso) {
    if (!iso) return '';
    var parts = iso.split('-');
    if (parts.length !== 3) return iso;
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return Number(parts[2]) + ' ' + months[Number(parts[1]) - 1] + ' ' + parts[0];
  }

  function daysBetween(fromISO, toISO) {
    var a = fromISO.split('-'), b = toISO.split('-');
    var d1 = Date.UTC(Number(a[0]), Number(a[1]) - 1, Number(a[2]));
    var d2 = Date.UTC(Number(b[0]), Number(b[1]) - 1, Number(b[2]));
    return Math.round((d2 - d1) / 86400000);
  }

  /* ---------- tabs ---------- */

  function selectTab(name) {
    var tabs = document.querySelectorAll('.tab');
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i].getAttribute('data-tab') === name;
      tabs[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
    show($('panel-books'), name === 'books');
    show($('panel-issue'), name === 'issue');
    show($('panel-records'), name === 'records');
    if (name === 'issue' && !state.selectedBook) {
      $('book-search').focus();
    }
    if (name === 'records') refreshIssues();
  }

  /* ---------- books ---------- */

  function renderBooks() {
    var mark = fingerprint(state.books);
    if (mark === lastDrawn.books) return;
    lastDrawn.books = mark;

    var body = $('books-table').querySelector('tbody');
    var box = scrollBox(body);
    var scroll = box ? box.scrollTop : 0;
    var pageTop = pageScroll();
    body.innerHTML = '';
    var books = state.books;
    $('books-count').textContent = books.length ? '(' + books.length + ')' : '';
    show($('books-empty'), books.length === 0);

    books.forEach(function (book) {
      var tr = document.createElement('tr');

      var code = document.createElement('td');
      code.className = 'code';
      code.dataset.label = 'Book ID';
      code.textContent = book.code;

      var title = document.createElement('td');
      title.className = 'title';
      title.dataset.label = 'Title';
      title.textContent = book.title;

      var author = document.createElement('td');
      author.className = 'muted';
      author.dataset.label = 'Author';
      author.textContent = book.author;

      // The copies count is the one number a library changes after a book is
      // saved, when another copy arrives or one is written off.
      var copies = document.createElement('td');
      copies.className = 'num copies-cell';
      copies.dataset.label = 'Copies';

      var fewer = document.createElement('button');
      fewer.type = 'button';
      fewer.className = 'step';
      fewer.textContent = '\u2212';
      fewer.title = 'One copy fewer';
      fewer.setAttribute('aria-label', 'One copy fewer of ' + book.title);
      fewer.addEventListener('click', function () {
        store.removeCopy(book.id).then(function () {
          message($('book-msg'), book.title + ' now has ' + (book.copies - 1) + ' copies.', true);
          return refreshBooks();
        }).catch(function (err) {
          message($('book-msg'), errorText(err));
        });
      });

      var count = document.createElement('span');
      count.className = 'copies-n';
      count.textContent = book.copies;

      var more = document.createElement('button');
      more.type = 'button';
      more.className = 'step';
      more.textContent = '+';
      more.title = 'One copy more';
      more.setAttribute('aria-label', 'One copy more of ' + book.title);
      more.addEventListener('click', function () {
        store.addCopies(book.id, 1).then(function () {
          message($('book-msg'), book.title + ' now has ' + (book.copies + 1) + ' copies.', true);
          return refreshBooks();
        }).catch(function (err) {
          message($('book-msg'), errorText(err));
        });
      });

      copies.appendChild(fewer);
      copies.appendChild(count);
      copies.appendChild(more);

      var available = document.createElement('td');
      available.className = 'num';
      available.dataset.label = 'Available';
      available.textContent = book.available;

      var actions = document.createElement('td');
      actions.className = 'cell-action';
      var remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn-link';
      remove.textContent = 'Remove';
      if (book.onLoan > 0) {
        remove.disabled = true;
        remove.title = book.onLoan + ' out with students';
      }
      remove.addEventListener('click', function () {
        if (!global.confirm('Remove ' + book.title + ' (' + book.code + ') from the book list?')) return;
        store.removeBook(book.id).then(function () {
          message($('book-msg'), book.title + ' removed.', true);
          return refreshBooks();
        }).catch(function (err) {
          message($('book-msg'), errorText(err));
        });
      });
      actions.appendChild(remove);

      tr.appendChild(code);
      tr.appendChild(title);
      tr.appendChild(author);
      tr.appendChild(copies);
      tr.appendChild(available);
      tr.appendChild(actions);
      body.appendChild(tr);
    });
    if (box) box.scrollTop = scroll;
    setPageScroll(pageTop);
  }

  /*
   * With a few hundred issues on a busy desk the window re-reads the records
   * every few seconds. Rebuilding the table when nothing has changed would
   * flicker, drop the scroll position and steal clicks, so each table keeps a
   * fingerprint of what it last drew and redraws only when that changes.
   */
  var lastDrawn = { books: '', issues: '' };

  function fingerprint(value) {
    var text = JSON.stringify(value);
    var hash = 5381;
    for (var i = 0; i < text.length; i++) {
      hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
    }
    return text.length + ':' + hash;
  }

  function pageScroll() {
    var root = document.scrollingElement || document.documentElement;
    return root ? root.scrollTop : 0;
  }

  function setPageScroll(top) {
    var root = document.scrollingElement || document.documentElement;
    if (root && top) root.scrollTop = top;
  }

  function scrollBox(body) {
    var node = body.parentNode;
    while (node && node.nodeType === 1) {
      if (node.classList && node.classList.contains('table-scroll')) return node;
      node = node.parentNode;
    }
    return null;
  }

  function refreshBooks() {
    return store.listBooks().then(function (books) {
      state.books = books;
      renderBooks();
      if (state.selectedBook) {
        // Keep the chosen book in step with its copy count.
        var fresh = books.filter(function (b) { return b.id === state.selectedBook.id; })[0];
        state.selectedBook = fresh || null;
        if (!fresh) clearSelection();
      }
      refreshRecovered();
    }).catch(function (err) {
      refreshFailed(err);
    });
  }

  function onSubmitBook(event) {
    event.preventDefault();
    var titleEl = $('book-title');
    var authorEl = $('book-author');
    var copiesEl = $('book-copies');

    store.addBook({
      title: titleEl.value,
      author: authorEl.value,
      copies: copiesEl.value
    }).then(function (saved) {
      message($('book-msg'), saved.title + ' saved as ' + saved.code + '.', true);
      titleEl.value = '';
      authorEl.value = '';
      copiesEl.value = '1';
      titleEl.focus();
      return refreshBooks();
    }).catch(function (err) {
      message($('book-msg'), errorText(err));
    });
  }

  /* ---------- book picker ---------- */

  function closeOptions() {
    show($('book-options'), false);
    $('book-search').setAttribute('aria-expanded', 'false');
    state.activeOption = -1;
  }

  function optionLabel(book) {
    return book.title + ' — ' + book.author;
  }

  function availabilityText(book) {
    if (book.available === 0) return 'All out';
    return book.available + ' of ' + book.copies + ' available';
  }

  function renderOptions(term) {
    var list = $('book-options');
    list.innerHTML = '';
    state.options = [];

    if (state.books.length === 0) {
      var none = document.createElement('li');
      none.className = 'is-none';
      none.textContent = 'No books saved yet. Add one in the Books tab first.';
      list.appendChild(none);
      show(list, true);
      $('book-search').setAttribute('aria-expanded', 'true');
      return;
    }

    var token = ++state.searchToken;
    store.searchBooks(term).then(function (matches) {
      // A later keystroke has already asked for something else.
      if (token !== state.searchToken) return;
      state.options = matches;
      list.innerHTML = '';
      if (matches.length === 0) {
        var empty = document.createElement('li');
        empty.className = 'is-none';
        empty.textContent = 'No book matches "' + term + '".';
        list.appendChild(empty);
        show(list, true);
        $('book-search').setAttribute('aria-expanded', 'true');
        return;
      }
      matches.forEach(function (book, index) {
        var li = document.createElement('li');
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', 'false');
        li.dataset.index = String(index);
        if (book.available === 0) li.classList.add('is-out');

        var main = document.createElement('span');
        main.className = 'opt-main';
        var title = document.createElement('span');
        title.className = 'opt-title';
        title.textContent = book.title;
        var meta = document.createElement('span');
        meta.className = 'opt-meta';
        meta.textContent = book.author + ' · ' + book.code;
        main.appendChild(title);
        main.appendChild(meta);

        var avail = document.createElement('span');
        avail.className = 'opt-avail';
        avail.textContent = availabilityText(book);

        li.appendChild(main);
        li.appendChild(avail);

        // Tap or click picks the book.
        li.addEventListener('mousedown', function (e) {
          e.preventDefault();
          chooseBook(index);
        });
        list.appendChild(li);
      });
      state.activeOption = -1;
      show(list, true);
      $('book-search').setAttribute('aria-expanded', 'true');
    });
  }

  function highlight(index) {
    var items = $('book-options').querySelectorAll('li[role="option"]');
    for (var i = 0; i < items.length; i++) {
      var on = i === index;
      items[i].classList.toggle('is-active', on);
      items[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
    state.activeOption = index;
  }

  function chooseBook(index) {
    var book = state.options[index];
    if (!book) return;
    state.selectedBook = book;
    $('book-search').value = optionLabel(book);
    $('book-search').setAttribute('aria-invalid', 'false');
    show($('book-clear'), true);
    closeOptions();
    message($('issue-msg'), '');
    $('student-name').focus();
  }

  function clearSelection() {
    state.selectedBook = null;
    $('book-search').value = '';
    show($('book-clear'), false);
    closeOptions();
  }

  function onSearchInput() {
    // Typing again means the old pick no longer applies.
    if (state.selectedBook) {
      state.selectedBook = null;
      show($('book-clear'), false);
    }
    renderOptions($('book-search').value);
  }

  function onSearchKey(event) {
    var count = state.options.length;
    if (event.key === 'ArrowDown' && count) {
      event.preventDefault();
      if (!$('book-options').hidden) {
        highlight(Math.min(state.activeOption + 1, count - 1));
      } else {
        renderOptions($('book-search').value);
      }
    } else if (event.key === 'ArrowUp' && count) {
      event.preventDefault();
      highlight(Math.max(state.activeOption - 1, 0));
    } else if (event.key === 'Enter') {
      if (!$('book-options').hidden && state.activeOption > -1) {
        event.preventDefault();
        chooseBook(state.activeOption);
      } else if (!$('book-options').hidden && state.options.length === 1) {
        event.preventDefault();
        chooseBook(0);
      }
    } else if (event.key === 'Escape') {
      closeOptions();
    }
  }

  /* ---------- issue ---------- */

  function onSubmitIssue(event) {
    event.preventDefault();
    var bookInput = $('book-search');
    if (!state.selectedBook) {
      bookInput.setAttribute('aria-invalid', 'true');
      message($('issue-msg'), 'Pick the book from the list.');
      bookInput.focus();
      return;
    }
    store.issueBook({
      bookId: state.selectedBook.id,
      studentName: $('student-name').value,
      studentClass: $('student-class').value,
      studentSection: $('student-section').value,
      issueDate: $('issue-date').value,
      dueDate: $('due-date').value
    }).then(function (saved) {
      message($('issue-msg'), saved.bookTitle + ' issued, due ' + formatDate(saved.dueDate) + '.', true);
      clearSelection();
      $('student-name').value = '';
      $('student-class').value = '';
      $('student-section').value = '';
      setDates();
      bookInput.focus();
      return Promise.all([refreshBooks(), refreshIssues()]);
    }).catch(function (err) {
      message($('issue-msg'), errorText(err));
    });
  }

  // A refresh can fail because the shared folder went away. That has to be
  // visible from any tab, so it goes in the footer and clears itself when the
  // folder comes back.
  var footerError = false;

  function refreshFailed(err) {
    if (err && err.needsSignIn) { global.location.reload(); return; }
    footerError = true;
    var text = errorText(err);
    $('foot-note').textContent = text;
    message($('book-msg'), text);
    message($('issue-msg'), text);
  }

  function refreshRecovered() {
    if (!footerError) return;
    footerError = false;
    message($('book-msg'), '');
    message($('issue-msg'), '');
    showDataFile();
  }

  function showDataFile() {
    return store.adapter.info().then(function (info) {
      $('foot-note').textContent = 'Banasthali School library records. Records folder: ' +
        (info.dataDir || info.dataFile || '');
      return info;
    }).catch(function () { /* the footer is not worth an error message */ });
  }

  function setDates() {
    var today = global.Library.todayISO();
    $('issue-date').value = today;
    $('due-date').value = global.Library.addDaysISO(today, 14);
  }

  /* ---------- records ---------- */

  function renderIssues() {
    var today = global.Library.todayISO();
    var mark = fingerprint({ issues: state.issues, filter: state.filter, today: today });
    if (mark === lastDrawn.issues) return;
    lastDrawn.issues = mark;

    var body = $('records-table').querySelector('tbody');
    var box = scrollBox(body);
    var scroll = box ? box.scrollTop : 0;
    var pageTop = pageScroll();
    body.innerHTML = '';

    var rows = state.issues.filter(function (issue) {
      if (state.filter === 'all') return true;
      return issue.status === state.filter;
    });

    var out = state.issues.filter(function (i) { return i.status === 'out'; }).length;
    var overdue = state.issues.filter(function (i) { return i.status === 'overdue'; }).length;
    var returned = state.issues.filter(function (i) { return i.status === 'returned'; }).length;
    var summary = out + ' out, ' + overdue + ' overdue, ' + returned + ' returned';
    $('records-summary').textContent = summary;

    show($('records-empty'), rows.length === 0);

    rows.forEach(function (issue) {
      var tr = document.createElement('tr');

      var student = document.createElement('td');
      student.dataset.label = 'Student';
      student.textContent = issue.studentName;

      var klass = document.createElement('td');
      klass.className = 'nowrap';
      klass.dataset.label = 'Class';
      klass.textContent = issue.studentClass + ' · ' + issue.studentSection;

      var book = document.createElement('td');
      book.dataset.label = 'Book';
      var titleSpan = document.createElement('span');
      titleSpan.className = 'title';
      titleSpan.textContent = issue.bookTitle;
      var codeSpan = document.createElement('span');
      codeSpan.className = 'code';
      codeSpan.textContent = ' ' + issue.bookCode;
      book.appendChild(titleSpan);
      book.appendChild(codeSpan);

      var issued = document.createElement('td');
      issued.className = 'nowrap muted';
      issued.dataset.label = 'Issued';
      issued.textContent = formatDate(issue.issueDate);

      var due = document.createElement('td');
      due.className = 'nowrap';
      due.dataset.label = 'Deadline';
      due.textContent = formatDate(issue.dueDate);

      var status = document.createElement('td');
      status.dataset.label = 'Status';
      var tag = document.createElement('span');
      tag.className = 'tag ' + issue.status;
      if (issue.status === 'overdue') {
        var late = daysBetween(issue.dueDate, today);
        tag.textContent = late === 1 ? 'Overdue 1 day' : 'Overdue ' + late + ' days';
      } else if (issue.status === 'out') {
        tag.textContent = 'Out';
      } else {
        tag.textContent = 'Returned ' + formatDate(issue.returnedAt);
      }
      status.appendChild(tag);

      var actions = document.createElement('td');
      actions.className = 'cell-action';
      if (issue.status !== 'returned') {
        var back = document.createElement('button');
        back.type = 'button';
        back.className = 'btn-link';
        back.textContent = 'Take back';
        back.addEventListener('click', function () {
          store.returnIssue(issue.id).then(function () {
            return Promise.all([refreshIssues(), refreshBooks()]);
          }).catch(function (err) {
            message($('issue-msg'), errorText(err));
          });
        });
        actions.appendChild(back);
      }

      tr.appendChild(student);
      tr.appendChild(klass);
      tr.appendChild(book);
      tr.appendChild(issued);
      tr.appendChild(due);
      tr.appendChild(status);
      tr.appendChild(actions);
      body.appendChild(tr);
    });
    if (box) box.scrollTop = scroll;
    setPageScroll(pageTop);
  }

  function refreshIssues() {
    return store.listIssues().then(function (issues) {
      state.issues = issues;
      renderIssues();
      refreshRecovered();
    }).catch(function (err) {
      refreshFailed(err);
    });
  }

  /* ---------- access gate ---------- */

  /*
   * Two modes, and they are not the same thing:
   *
   * Shared database: the password is checked by the server (the Supabase
   * function) and never appears in this file. Nothing in the page grants
   * access; a wrong password simply fails at the server.
   *
   * Browser storage: there is no server to ask, so this screen lock is only
   * that, a lock on the screen. The two strings below are visible to anyone
   * who reads this file. It is here because that is what was asked for, and
   * because the records it guards live only in that browser anyway.
   */
  var LOCAL_ACCESS = { user: 'BPS', pass: 'LIB2026' };
  var GATE_KEY = 'banasthali.gate';

  function gateIsOpen() {
    if (store.isRemote) return store.hasSession();
    try {
      return global.sessionStorage.getItem(GATE_KEY) === 'open';
    } catch (e) {
      return false;
    }
  }

  function unlock() {
    if (!store.isRemote) {
      try {
        global.sessionStorage.setItem(GATE_KEY, 'open');
      } catch (e) { /* private mode: the gate asks again next time */ }
    }
    document.body.classList.remove('locked');
    $('gate').setAttribute('hidden', '');
  }

  function lockScreen() {
    document.body.classList.add('locked');
    $('gate').removeAttribute('hidden');
    $('gate-user').value = '';
    $('gate-pass').value = '';
    $('gate-user').focus();
  }

  function onSubmitGate(event) {
    event.preventDefault();
    var user = $('gate-user').value.trim();
    var pass = $('gate-pass').value;
    var button = $('gate-form').querySelector('button[type="submit"]');
    var attempt;

    button.disabled = true;

    if (store.isRemote || store.isDesktop) {
      // The server, or the app's own main process, decides. A wrong password
      // comes back as an error, never as a comparison in this file.
      attempt = store.signIn(user, pass);
    } else if (user.toUpperCase() === LOCAL_ACCESS.user && pass === LOCAL_ACCESS.pass) {
      attempt = Promise.resolve({ local: true });
    } else {
      attempt = Promise.reject(new Error('That username and password do not match.'));
    }

    attempt.then(function () {
      message($('gate-msg'), '');
      unlock();
      start();
    }).catch(function (err) {
      message($('gate-msg'), errorText(err));
      $('gate-pass').value = '';
      $('gate-pass').focus();
    }).then(function () {
      button.disabled = false;
    });
  }

  function signOut() {
    var done = function () {
      try {
        global.sessionStorage.removeItem(GATE_KEY);
      } catch (e) { /* nothing to clear */ }
      global.location.reload();
    };
    // Wait for the app to actually close the session before reloading, so the
    // records are locked the moment the screen comes back.
    var pending = store.signOut();
    if (pending && pending.then) pending.then(done, done);
    else done();
  }

  function boot() {
    $('gate-form').addEventListener('submit', onSubmitGate);
    $('sign-out').addEventListener('click', signOut);
    if (gateIsOpen()) {
      unlock();
      start();
    } else {
      $('gate-user').focus();
    }
  }

  /* ---------- start ---------- */

  var started = false;

  function start() {
    if (started) return;
    started = true;

    el = {
      bookForm: $('book-form'),
      issueForm: $('issue-form')
    };

    var tabs = document.querySelectorAll('.tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].addEventListener('click', function () {
        selectTab(this.getAttribute('data-tab'));
      });
    }

    el.bookForm.addEventListener('submit', onSubmitBook);
    el.issueForm.addEventListener('submit', onSubmitIssue);

    var search = $('book-search');
    search.addEventListener('input', onSearchInput);
    search.addEventListener('keydown', onSearchKey);
    search.addEventListener('focus', function () {
      if (search.value && !state.selectedBook) renderOptions(search.value);
    });
    $('book-clear').addEventListener('click', function () {
      clearSelection();
      search.focus();
    });

    document.addEventListener('click', function (event) {
      if (!event.target.closest('.book-field')) closeOptions();
    });

    var chips = document.querySelectorAll('.chip');
    for (var c = 0; c < chips.length; c++) {
      chips[c].addEventListener('click', function () {
        state.filter = this.getAttribute('data-filter');
        for (var k = 0; k < chips.length; k++) {
          chips[k].setAttribute('aria-pressed', chips[k] === this ? 'true' : 'false');
        }
        renderIssues();
      });
    }

    setDates();
    $('issue-date').addEventListener('change', function () {
      if (!this.value) return;
      var due = $('due-date');
      if (!due.value || due.value < this.value) {
        due.value = global.Library.addDaysISO(this.value, 14);
      }
    });

    // Where the records actually live, said plainly in the footer.
    if (store.isRemote) {
      $('foot-note').textContent =
        'Banasthali School library records. Shared database: changes appear on the other PCs within a few seconds.';
    }

    if (store.isDesktop) {
      showDataFile();
      var choose = $('choose-folder');
      if (choose) {
        choose.removeAttribute('hidden');
        choose.addEventListener('click', function () {
          store.adapter.chooseFolder().then(function (reply) {
            if (!reply || reply.canceled) return;
            selectTab('books');
            showDataFile();
            if (reply.outcome === 'adopted') {
              message($('book-msg'), 'Now using the records already in that folder: ' + reply.books +
                ' books and ' + reply.issues + ' issue records.', true);
            } else if (reply.outcome === 'replaced-unreadable') {
              message($('book-msg'), 'That folder had a records file that could not be read. It was kept aside ' +
                'as a separate file, and this library was copied into the folder.', true);
            } else {
              message($('book-msg'), 'Records moved to that folder. Every PC pointed at it will see them.', true);
            }
            return Promise.all([refreshBooks(), refreshIssues()]);
          }).catch(function (err) {
            message($('book-msg'), errorText(err));
          });
        });
      }
    }

    selectTab('books');
    refreshBooks().then(refreshIssues);

    if (store.isDesktop) {
      // The records file may be on a shared folder, so another PC can change it
      // while this window is open. Re-read it every few seconds so both PCs
      // show the same library without anyone pressing anything.
      // Both tables are re-read even while a book is picked: the list of
      // matches only redraws when someone types, so the form is not disturbed,
      // and a stale "available" count is how a librarian ends up promising a
      // book that another PC has just issued.
      global.setInterval(function () {
        if (document.visibilityState !== 'visible') return;
        refreshBooks();
        refreshIssues();
      }, 5000);
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') {
          refreshBooks();
          refreshIssues();
        }
      });
    }

    if (store.isRemote) {
      // Light polling, only while the tab is in front, so a book added on one
      // PC shows up on the others without anyone reloading.
      global.setInterval(function () {
        if (document.visibilityState !== 'visible') return;
        refreshBooks();
        refreshIssues();
      }, 15000);
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') {
          refreshBooks();
          refreshIssues();
        }
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
