import { session } from '@/lib/session';
import { LibraryError, importRecords, readRecordsFile } from '@/lib/library';

/*
 * Every answer is a relative redirect, so the browser stays on the host it came
 * in on: an absolute one built from request.url can point at a different host
 * name, and the login cookie would not travel with it.
 */
function backTo(path, params) {
  const query = new URLSearchParams(params).toString();
  return new Response(null, {
    status: 303,
    headers: { Location: path + (query ? '?' + query : '') }
  });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/*
 * The import is a plain form post rather than a server action, so it can also be
 * run from a terminal with curl when a records file is too big to fuss with in
 * a browser. Either way the login is checked here, on the server.
 */
export async function POST(request) {
  const me = await session();
  if (!me || me.role !== 'teacher') {
    return backTo('/login', {});
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return backTo('/import', { err: 'That upload did not arrive. Try again.' });
  }

  const file = form.get('file');
  const mode = String(form.get('mode') || 'replace') === 'merge' ? 'merge' : 'replace';

  if (!file || typeof file === 'string' || typeof file.text !== 'function') {
    return backTo('/import', { err: 'Choose the records file first.' });
  }
  if (file.size > 20 * 1024 * 1024) {
    return backTo('/import', { err: 'That file is too large to be a records file.' });
  }

  try {
    const parsed = readRecordsFile(await file.text());
    if (parsed.problems.length) {
      return backTo('/import', { err: 'Nothing was imported. ' + parsed.problems.slice(0, 3).join(' ') });
    }
    const result = await importRecords(parsed, { mode });
    const message = [
      `${result.booksAdded} books and ${result.issuesAdded} records imported`,
      result.booksKept ? `${result.booksKept} books already here` : '',
      result.issuesSkipped ? `${result.issuesSkipped} records already here` : '',
      result.issuesUnmatched ? `${result.issuesUnmatched} records had no matching book` : ''
    ].filter(Boolean).join(', ') + '.';
    return backTo('/import', { msg: message });
  } catch (err) {
    if (err instanceof LibraryError) {
      return backTo('/import', { err: err.message });
    }
    throw err;
  }
}
