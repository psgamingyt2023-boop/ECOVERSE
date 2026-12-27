import Link from 'next/link';
import { requireTeacher } from '@/lib/auth';
import { listClasses, listIssues, listYears } from '@/lib/library';
import { returnAction } from '@/app/actions';
import FilterForm from './FilterForm';

export const metadata = { title: 'Records — School library records' };
export const dynamic = 'force-dynamic';

function day(iso) {
  if (!iso) return '—';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return `${Number(d)} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1]} ${y}`;
}

const STATUS_LABEL = { all: 'All', out: 'Out', overdue: 'Overdue', returned: 'Returned' };

export default async function RecordsPage({ searchParams }) {
  await requireTeacher();
  const params = await searchParams;
  const year = typeof params.year === 'string' && params.year ? params.year : 'all';
  const klass = typeof params.klass === 'string' && params.klass ? params.klass : 'all';
  const status = typeof params.status === 'string' && params.status ? params.status : 'all';

  const [years, classes, { counts, rows }] = await Promise.all([
    listYears(),
    listClasses(),
    listIssues({ year, klass, status })
  ]);

  const href = (next) => {
    const q = new URLSearchParams();
    q.set('year', next.year ?? year);
    q.set('klass', next.klass ?? klass);
    q.set('status', next.status ?? status);
    return '/records?' + q.toString();
  };

  return (
    <section>
      <h2>Issued books</h2>

      <div className="toolbar">
        <div className="chips" role="group" aria-label="Filter by status">
          {['all', 'out', 'overdue', 'returned'].map((key) => (
            <Link
              key={key}
              href={href({ status: key })}
              className={'chip' + (status === key ? ' chip-on' : '')}
              aria-pressed={status === key}
            >
              {STATUS_LABEL[key]}
            </Link>
          ))}
        </div>

        <FilterForm years={years} classes={classes} year={year} klass={klass} status={status} />
      </div>

      <p className="summary">
        {counts.out} out, {counts.overdue} overdue, {counts.returned} returned ·{' '}
        {year === 'all' ? 'all years' : year} · {klass === 'all' ? 'all classes' : klass}
      </p>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Student</th>
              <th>Class</th>
              <th>Book</th>
              <th>Shelf</th>
              <th>Issued</th>
              <th>Deadline</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td data-label="Student">{row.student_name}</td>
                <td data-label="Class" className="nowrap">{row.klass}</td>
                <td data-label="Book">
                  <strong>{row.title}</strong>
                  <span className="sub">{row.code}</span>
                </td>
                <td data-label="Shelf">{row.shelf || '—'}</td>
                <td data-label="Issued" className="nowrap">{day(row.issueDate)}</td>
                <td data-label="Deadline" className="nowrap">{day(row.dueDate)}</td>
                <td data-label="Status">
                  <span className={'tag ' + row.status}>
                    {row.status === 'overdue'
                      ? `Overdue ${row.daysLate} ${row.daysLate === 1 ? 'day' : 'days'}`
                      : row.status === 'out'
                        ? 'Out'
                        : `Returned ${day(row.returnedOn)}`}
                  </span>
                </td>
                <td className="cell-action">
                  {row.status === 'returned' ? null : (
                    <form action={returnAction}>
                      <input type="hidden" name="id" value={row.id} />
                      <button className="link-btn" type="submit">Take back</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="empty">
                  Nothing matches that in {year === 'all' ? 'any year' : year}
                  {klass === 'all' ? '' : ` for ${klass}`}.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}
