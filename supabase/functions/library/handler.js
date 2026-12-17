/*
 * The library records function.
 *
 * This is the only thing that touches the database. It runs on Supabase's
 * servers, holds the secret key, and checks the staff password before it does
 * anything. The web page gets the publishable key and nothing else, and the
 * tables have row level security on with no policies, so a browser holding the
 * publishable key cannot read or write a single row.
 *
 * Written as plain JavaScript with no Deno-only APIs so the same code can be
 * exercised in a normal test harness as well as deployed.
 *
 * Routes (all JSON):
 *   POST   /login              { username, password } -> { token, expiresAt }
 *   GET    /state                                   -> { books, issues }
 *   POST   /books              { title, author, copies }
 *   DELETE /books/<id>
 *   POST   /issues             { bookId, studentName, studentClass,
 *                                studentSection, issueDate, dueDate }
 *   POST   /issues/<id>/return
 *
 * Everything except /login needs `x-session: <token>`.
 */

const SESSION_HOURS = 12;

export async function handle(request, env, fetchImpl) {
  const doFetch = fetchImpl || globalThis.fetch;
  const cors = corsHeaders(request, env);

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors });
  }

  const url = new URL(request.url);
  const path = trimSlash(url.pathname).replace(/^.*\/functions\/v1\/library/, '');

  try {
    if (path === '/login' && request.method === 'POST') {
      return await login(request, env, cors);
    }

    const session = await checkSession(request, env);
    if (!session.ok) {
      return json({ error: session.error }, 401, cors);
    }

    if (path === '/state' && request.method === 'GET') {
      return await getState(env, doFetch, cors);
    }
    if (path === '/books' && request.method === 'POST') {
      return await addBook(request, env, doFetch, cors);
    }
    if (path.startsWith('/books/') && request.method === 'DELETE') {
      return await removeBook(path.slice('/books/'.length), env, doFetch, cors);
    }
    if (path === '/issues' && request.method === 'POST') {
      return await issueBook(request, env, doFetch, cors);
    }
    if (path.startsWith('/issues/') && path.endsWith('/return') && request.method === 'POST') {
      const id = path.slice('/issues/'.length, -'/return'.length);
      return await returnBook(id, env, doFetch, cors);
    }

    return json({ error: 'Not found.' }, 404, cors);
  } catch (err) {
    const message = (err && err.userMessage) || 'The library database could not complete that.';
    return json({ error: message }, 500, cors);
  }
}

/* ---------- staff login ---------- */

async function login(request, env, cors) {
  const body = await readJson(request);
  if (!body) return json({ error: 'Send a username and password.' }, 400, cors);

  const username = String(body.username || '').trim();
  const password = String(body.password || '');

  const expectedUser = String(env.STAFF_USER || 'BPS');
  const expectedPassword = String(env.STAFF_PASSWORD || '');

  if (!expectedPassword) {
    return json({ error: 'This function has no staff password set. Add STAFF_PASSWORD in the Supabase function secrets.' }, 500, cors);
  }

  const userOk = sameText(username.toUpperCase(), expectedUser.toUpperCase());
  const passOk = sameText(password, expectedPassword);
  if (!userOk || !passOk) {
    return json({ error: 'That username and password do not match.' }, 401, cors);
  }

  const expiresAt = Date.now() + SESSION_HOURS * 3600 * 1000;
  // The token carries its own expiry in front of the signature, so the server
  // can reject an old one without storing anything.
  const token = String(expiresAt) + '.' + (await sign(String(expiresAt), env));
  return json({ token, expiresAt }, 200, cors);
}

async function checkSession(request, env) {
  const token = request.headers.get('x-session') || '';
  if (!token) return { ok: false, error: 'Sign in first.' };
  const dot = token.indexOf('.');
  if (dot < 1) return { ok: false, error: 'Sign in first.' };

  const expiresAt = Number(token.slice(0, dot));
  if (!isFinite(expiresAt) || Date.now() > expiresAt) {
    return { ok: false, error: 'That session has expired. Sign in again.' };
  }
  const expected = String(expiresAt) + '.' + (await sign(String(expiresAt), env));
  if (!sameText(token, expected)) {
    return { ok: false, error: 'Sign in first.' };
  }
  return { ok: true };
}

async function sign(message, env) {
  const secret = String(env.STAFF_SECRET || '') || 'unset-secret';
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  const bytes = new Uint8Array(signature);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function sameText(a, b) {
  const x = new TextEncoder().encode(String(a));
  const y = new TextEncoder().encode(String(b));
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

/* ---------- data ---------- */

async function getState(env, doFetch, cors) {
  const [books, issues] = await Promise.all([
    rest(env, '/books?select=id,code,title,author,copies,created_at&order=code.asc', {}, doFetch),
    rest(env, '/issues?select=id,book_id,student_name,student_class,student_section,issue_date,due_date,returned_on,created_at&order=created_at.desc', {}, doFetch)
  ]);
  if (!books.ok) return json({ error: await restError(books) }, books.status, cors);
  if (!issues.ok) return json({ error: await restError(issues) }, issues.status, cors);
  return json({
    books: await books.json(),
    issues: await issues.json()
  }, 200, cors);
}

async function addBook(request, env, doFetch, cors) {
  const body = await readJson(request);
  if (!body) return json({ error: 'Send the book details.' }, 400, cors);

  const title = clean(body.title);
  const author = clean(body.author);
  const copies = Math.floor(Number(body.copies));

  if (!title) return json({ error: 'Enter the book title.' }, 400, cors);
  if (!author) return json({ error: 'Enter the author.' }, 400, cors);
  if (!isFinite(copies) || copies < 1) return json({ error: 'Copies must be 1 or more.' }, 400, cors);

  // The page sends its own id so the book it just added can be matched to the
  // row that comes back. Anything that is not a uuid is ignored and the
  // database picks one.
  const row = { title, author, copies };
  if (isUuid(body.id)) row.id = body.id;

  const response = await rest(env, '/books', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify(row)
  }, doFetch);

  if (!response.ok) return json({ error: await restError(response) }, response.status, cors);
  const rows = await response.json();
  return json({ book: rows[0] }, 201, cors);
}

async function removeBook(id, env, doFetch, cors) {
  if (!isUuid(id)) return json({ error: 'That book is no longer in the list.' }, 400, cors);
  const response = await rest(env, `/books?id=eq.${id}`, { method: 'DELETE' }, doFetch);
  if (!response.ok) return json({ error: await restError(response) }, response.status, cors);
  return json({ removed: true }, 200, cors);
}

async function issueBook(request, env, doFetch, cors) {
  const body = await readJson(request);
  if (!body) return json({ error: 'Send the issue details.' }, 400, cors);

  const bookId = String(body.bookId || '');
  const studentName = clean(body.studentName);
  const studentClass = clean(body.studentClass);
  const studentSection = clean(body.studentSection);
  const issueDate = String(body.issueDate || '');
  const dueDate = String(body.dueDate || '');

  if (!isUuid(bookId)) return json({ error: 'Pick the book from the list.' }, 400, cors);
  if (!studentName) return json({ error: 'Enter the student name.' }, 400, cors);
  if (!studentClass) return json({ error: 'Enter the class.' }, 400, cors);
  if (!studentSection) return json({ error: 'Enter the section.' }, 400, cors);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) return json({ error: 'Enter the issue date.' }, 400, cors);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return json({ error: 'Enter the return deadline.' }, 400, cors);
  if (dueDate < issueDate) return json({ error: 'The return deadline cannot be before the issue date.' }, 400, cors);

  const response = await rest(env, '/issues', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      book_id: bookId,
      student_name: studentName,
      student_class: studentClass,
      student_section: studentSection,
      issue_date: issueDate,
      due_date: dueDate
    })
  }, doFetch);

  if (!response.ok) return json({ error: await restError(response) }, response.status, cors);
  const rows = await response.json();
  return json({ issue: rows[0] }, 201, cors);
}

async function returnBook(id, env, doFetch, cors) {
  if (!isUuid(id)) return json({ error: 'That record is no longer there.' }, 400, cors);
  const today = new Date().toISOString().slice(0, 10);
  const response = await rest(env, `/issues?id=eq.${id}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ returned_on: today })
  }, doFetch);
  if (!response.ok) return json({ error: await restError(response) }, response.status, cors);
  return json({ returned: true }, 200, cors);
}

/* ---------- plumbing ---------- */

function rest(env, path, init, doFetch) {
  const base = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || '');
  const headers = {
    apikey: key,
    Authorization: 'Bearer ' + key,
    'Content-Type': 'application/json'
  };
  Object.assign(headers, (init && init.headers) || {});
  return doFetch(base + '/rest/v1' + path, { ...init, headers });
}

async function restError(response) {
  let detail = {};
  try {
    detail = await response.json();
  } catch (err) {
    detail = {};
  }
  const message = String(detail.message || '');
  const code = String(detail.code || '');

  if (code === '23505' || /duplicate key/i.test(message)) {
    if (/title/i.test(message)) return 'That book is already saved. Add copies to it instead.';
    return 'That record already exists.';
  }
  if (code === '23503' || /foreign key/i.test(message)) {
    return 'That book has issue records against it, so it has to stay in the list.';
  }
  if (code === '23514') {
    return message || 'The database refused this: a rule on the records was broken.';
  }
  if (response.status === 401 || response.status === 403) {
    return 'The function could not reach the library tables. Check the secret key it runs with.';
  }
  return message || 'The library database refused the request (' + response.status + ').';
}

function corsHeaders(request, env) {
  const origin = request.headers.get('origin') || '';
  const allowed = String(env.ALLOWED_ORIGIN || '').trim();
  const allowOrigin = allowed && allowed !== '*' ? allowed : (origin || '*');
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-session, x-client-info',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  };
}

function json(body, status, cors) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  });
}

async function readJson(request) {
  try {
    return await request.json();
  } catch (err) {
    return null;
  }
}

function clean(value) {
  return String(value == null ? '' : value).trim().replace(/\s+/g, ' ');
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
}

function trimSlash(path) {
  return path.replace(/\/+$/, '') || '/';
}
