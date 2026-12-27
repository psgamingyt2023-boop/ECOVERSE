import { requireTeacher } from '@/lib/auth';
import { bookSummary, listBooks } from '@/lib/library';
import { copiesAction } from '@/app/actions';
import BookForm from './BookForm';

export const metadata = { title: 'Books — School library records' };
export const dynamic = 'force-dynamic';

function money(value) {
  if (value === null || value === undefined || value === '') return '—';
  return '\u20b9' + Number(value).toLocaleString('en-IN');
}

function day(iso) {
  if (!iso) return '—';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return `${Number(d)} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1]} ${y}`;
}

export default async function BooksPage() {
  await requireTeacher();
  const [books, summary] = await Promise.all([listBooks(), bookSummary()]);

  return (
    <section>
      <div className="section-head">
        <h2>Books</h2>
        <details className="adder">
          <summary className="btn btn-primary">Add a book</summary>
          <BookForm />
        </details>
      </div>

      <p className="summary">
        {summary.available} of {summary.copies} copies on the shelf now · {summary.titles} titles ·{' '}
        {summary.out} out with students · {summary.study} study material
        {summary.incomplete ? ` · ${summary.incomplete} still need a type or a shelf` : ''}
      </p>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Book ID</th>
              <th>Title</th>
              <th>Type</th>
              <th>Shelf</th>
              <th>Cost</th>
              <th>Bought from</th>
              <th>Purchased</th>
              <th className="num">Copies</th>
              <th className="num">Free</th>
            </tr>
          </thead>
          <tbody>
            {books.map((book) => (
              <tr key={book.id}>
                <td data-label="Book ID" className="code">{book.code}</td>
                <td data-label="Title">
                  <strong>{book.title}</strong>
                  <span className="sub">{book.author}</span>
                </td>
                <td data-label="Type">{book.category || '—'}</td>
                <td data-label="Shelf">{book.shelf || '—'}</td>
                <td data-label="Cost">{money(book.cost)}</td>
                <td data-label="Bought from">{book.supplier || '—'}</td>
                <td data-label="Purchased">{day(book.boughtOn)}</td>
                <td data-label="Copies" className="num">
                  <span className="stepper">
                    <form action={copiesAction}>
                      <input type="hidden" name="id" value={book.id} />
                      <input type="hidden" name="direction" value="down" />
                      <button className="step" type="submit" aria-label={`One fewer copy of ${book.title}`}>−</button>
                    </form>
                    <span>{book.copies}</span>
                    <form action={copiesAction}>
                      <input type="hidden" name="id" value={book.id} />
                      <input type="hidden" name="direction" value="up" />
                      <button className="step" type="submit" aria-label={`One more copy of ${book.title}`}>+</button>
                    </form>
                  </span>
                </td>
                <td data-label="Free" className="num">{book.available}</td>
              </tr>
            ))}
            {books.length === 0 ? (
              <tr>
                <td colSpan={9} className="empty">
                  No books yet. Add one above, or bring the school&apos;s existing records in from the
                  Import tab.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}
