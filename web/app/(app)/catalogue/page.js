import Link from 'next/link';
import { requireAny } from '@/lib/auth';
import { catalogue } from '@/lib/library';

export const metadata = { title: 'Catalogue — School library records' };
export const dynamic = 'force-dynamic';

function day(iso) {
  if (!iso) return '—';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return `${Number(d)} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1]} ${y}`;
}

export default async function CataloguePage({ searchParams }) {
  const me = await requireAny();
  const params = await searchParams;
  const q = typeof params.q === 'string' ? params.q : '';
  const availableOnly = params.available === '1';

  const books = await catalogue({ q, availableOnly });

  return (
    <section>
      <h2>Catalogue</h2>
      <p className="lede">
        Every book the school has, with where it sits and when it is due back. Looking up only:
        nothing on this page can be changed.
      </p>

      <form className="search" method="get" action="/catalogue">
        <label className="field">
          <span className="sr-only">Find a book</span>
          <input
            name="q"
            type="search"
            defaultValue={q}
            placeholder="Find a book: title, author, shelf number or type"
          />
        </label>
        {availableOnly ? <input type="hidden" name="available" value="1" /> : null}
        <button className="btn" type="submit">Find</button>
      </form>

      <div className="chips">
        <Link href={q ? `/catalogue?q=${encodeURIComponent(q)}` : '/catalogue'}
          className={'chip' + (availableOnly ? '' : ' chip-on')}>
          All books
        </Link>
        <Link href={`/catalogue?${new URLSearchParams({ ...(q ? { q } : {}), available: '1' })}`}
          className={'chip' + (availableOnly ? ' chip-on' : '')}>
          On the shelf now
        </Link>
      </div>

      <p className="summary">
        {books.length} {books.length === 1 ? 'book' : 'books'}
        {q ? ` matching “${q}”` : ''}
        {availableOnly ? ' · on the shelf now' : ''}
      </p>

      <ul className="cards">
        {books.map((book) => (
          <li key={book.id} className="cat-card">
            <div className="cat-head">
              <h3>{book.title}</h3>
              <span className={'pill' + (book.available > 0 ? ' pill-ok' : '')}>
                {book.available > 0 ? `${book.available} on the shelf` : 'all out'}
              </span>
            </div>
            <p className="cat-meta">
              {book.author}
              {book.category ? ` · ${book.category}` : ''}
              {book.shelf ? ` · shelf ${book.shelf}` : ''}
            </p>
            {book.out.length ? (
              <ul className="who">
                {book.out.map((entry, index) => (
                  <li key={index}>
                    {entry.klass} · due {day(entry.due)}
                    {entry.overdue ? <span className="tag overdue">overdue</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
        {books.length === 0 ? <li className="empty">No book matches that.</li> : null}
      </ul>

      {me.role === 'teacher' ? (
        <p className="foot-note">You are signed in as staff.</p>
      ) : null}
    </section>
  );
}
