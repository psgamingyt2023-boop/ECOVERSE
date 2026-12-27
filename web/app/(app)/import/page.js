import { requireTeacher } from '@/lib/auth';
import { bookSummary } from '@/lib/library';

export const metadata = { title: 'Import — School library records' };
export const dynamic = 'force-dynamic';

export default async function ImportPage({ searchParams }) {
  await requireTeacher();
  const params = await searchParams;
  const summary = await bookSummary();
  const message = typeof params.msg === 'string' ? params.msg : '';
  const error = typeof params.err === 'string' ? params.err : '';

  return (
    <section className="narrow">
      <h2>Bring the school&apos;s records in</h2>

      <p className="lede">
        Choose <code>library-records.json</code>, the file the Windows app keeps. Every book with its
        type, shelf, cost and supplier, and every issue with its dates, is copied onto the website.
        The file is only read: it is not changed, and it is not kept on the server afterwards.
      </p>

      <p className="summary">
        {summary.titles} titles and {summary.copies} copies are on the site now.
      </p>

      <form action="/api/import" method="post" encType="multipart/form-data" className="card stack">
        <label className="field">
          <span>Records file</span>
          <input name="file" type="file" accept=".json,application/json" required />
        </label>

        <fieldset className="field radios">
          <legend>How to import</legend>
          <label>
            <input type="radio" name="mode" value="replace" defaultChecked />
            Start fresh — empty the site and copy the file in
          </label>
          <label>
            <input type="radio" name="mode" value="merge" />
            Add to what is here — keep the books already on the site
          </label>
        </fieldset>

        {error ? <p className="msg msg-bad" role="status">{error}</p> : null}
        {message ? <p className="msg msg-good" role="status">{message}</p> : null}

        <button className="btn btn-primary" type="submit">Import these records</button>
      </form>

      <h3>What each choice does</h3>
      <ul className="plain">
        <li>
          <strong>Start fresh</strong> empties the website first, so it becomes an exact copy of the
          file. Use this for the first import, or after fixing something in the file.
        </li>
        <li>
          <strong>Add to what is here</strong> keeps every book already on the site and skips any
          record that is already here, so running the same import twice changes nothing.
        </li>
      </ul>
    </section>
  );
}
