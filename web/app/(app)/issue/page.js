import { requireTeacher } from '@/lib/auth';
import { booksForIssue } from '@/lib/library';
import IssueForm from './IssueForm';

export const metadata = { title: 'Issue a book — School library records' };
export const dynamic = 'force-dynamic';

function isoToday() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function addDays(iso, days) {
  const date = new Date(iso + 'T00:00:00');
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

export default async function IssuePage() {
  await requireTeacher();
  const books = await booksForIssue();
  const today = isoToday();

  return (
    <section>
      <h2>Issue a book</h2>
      <IssueForm books={books} today={today} due={addDays(today, 14)} />
    </section>
  );
}
