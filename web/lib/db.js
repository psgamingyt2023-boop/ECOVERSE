import pg from 'pg';

/*
 * One pool per server process. On Vercel each instance keeps a couple of
 * connections at most, which is what the Supabase transaction pooler is built
 * for: the pooler holds the real connections and hands them out per query.
 */
const globalForDb = globalThis;

function needsSsl(url) {
  if (process.env.PGSSLMODE === 'disable') return false;
  if (/sslmode=(require|verify-ca|verify-full)/.test(url)) return true;
  // Anything not on this machine is a hosted database, which requires TLS.
  return !/^postgres(ql)?:\/\/[^@]*@?(localhost|127\.0\.0\.1)/.test(url);
}

export function pool() {
  if (globalForDb.__libraryPool) return globalForDb.__libraryPool;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set. Copy .env.example to .env.local and fill it in.');
  }

  const created = new pg.Pool({
    connectionString,
    max: Number(process.env.PGPOOL_MAX || 3),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    ssl: needsSsl(connectionString) ? { rejectUnauthorized: false } : undefined
  });

  // A pool that loses its idle connections must not take the process with it.
  created.on('error', (err) => console.error('database pool error', err.message));

  globalForDb.__libraryPool = created;
  return created;
}

export async function query(text, params) {
  return pool().query(text, params);
}

export async function withTransaction(fn) {
  const client = await pool().connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    try { await client.query('rollback'); } catch { /* the original error matters more */ }
    throw err;
  } finally {
    client.release();
  }
}
