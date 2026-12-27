import crypto from 'node:crypto';

/*
 * The login cookie and the two logins, with nothing from Next in here, so the
 * rules can be tested on their own.
 */

export const COOKIE_NAME = 'library_session';
export const SESSION_HOURS = 12;

function secret() {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 16) {
    throw new Error('SESSION_SECRET is not set, or is shorter than 16 characters.');
  }
  return value;
}

export function makeToken(role, now = Date.now()) {
  const payload = Buffer.from(
    JSON.stringify({ role, exp: now + SESSION_HOURS * 3600 * 1000 })
  ).toString('base64url');
  const mac = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  return payload + '.' + mac;
}

export function readToken(token, now = Date.now()) {
  if (typeof token !== 'string' || token.split('.').length !== 2) return null;
  const [payload, mac] = token.split('.');
  const want = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  const given = Buffer.from(mac, 'utf8');
  const expected = Buffer.from(want, 'utf8');
  if (given.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(given, expected)) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || (data.role !== 'teacher' && data.role !== 'student')) return null;
    if (typeof data.exp !== 'number' || data.exp < now) return null;
    return data;
  } catch {
    return null;
  }
}

export function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_HOURS * 3600
  };
}

export function credentials() {
  return {
    teacher: {
      user: process.env.STAFF_USER || 'BPS',
      password: process.env.STAFF_PASSWORD || 'LIB2026'
    },
    student: {
      user: process.env.STUDENT_USER || 'STUDENT',
      password: process.env.STUDENT_PASSWORD || 'LIB2026'
    }
  };
}

function sameText(a, b) {
  const left = Buffer.from(String(a), 'utf8');
  const right = Buffer.from(String(b), 'utf8');
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

/* 'teacher', 'student', or null. Both fields must match the same role. */
export function roleFor(username, password) {
  const all = credentials();
  const user = String(username || '').trim();
  const pass = String(password || '');
  let found = null;
  for (const role of ['teacher', 'student']) {
    const okUser = sameText(user.toUpperCase(), all[role].user.toUpperCase());
    const okPass = sameText(pass, all[role].password);
    if (okUser && okPass) found = role;
  }
  return found;
}
