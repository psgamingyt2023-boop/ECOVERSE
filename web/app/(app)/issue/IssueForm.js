'use client';

import { useActionState } from 'react';
import { issueAction } from '@/app/actions';

export default function IssueForm({ books, today, due }) {
  const [state, formAction, pending] = useActionState(issueAction, {});

  return (
    <form action={formAction} className="card stack">
      <label className="field">
        <span>Book</span>
        <select name="bookId" required defaultValue="">
          <option value="" disabled>Choose a book</option>
          {books.map((book) => (
            <option key={book.id} value={book.id}>
              {book.code} · {book.title} — {book.available} free
            </option>
          ))}
        </select>
      </label>

      <div className="grid2">
        <label className="field">
          <span>Student name</span>
          <input name="studentName" type="text" required maxLength={120} autoComplete="off" />
        </label>
        <label className="field">
          <span>Class</span>
          <input name="studentClass" type="text" required maxLength={20} placeholder="e.g. 8" />
        </label>
        <label className="field">
          <span>Section</span>
          <input name="studentSection" type="text" required maxLength={10} placeholder="e.g. B" />
        </label>
        <label className="field">
          <span>Issue date</span>
          <input name="issueDate" type="date" defaultValue={today} required />
        </label>
        <label className="field">
          <span>Return deadline</span>
          <input name="dueDate" type="date" defaultValue={due} required />
        </label>
      </div>

      {books.length === 0 ? (
        <p className="msg msg-bad">Every copy is out. Take one back on the Records tab first.</p>
      ) : null}
      {state?.error ? <p className="msg msg-bad" role="status">{state.error}</p> : null}
      {state?.ok ? <p className="msg msg-good" role="status">{state.message}</p> : null}

      <button className="btn btn-primary" type="submit" disabled={pending || books.length === 0}>
        {pending ? 'Issuing…' : 'Issue this book'}
      </button>
    </form>
  );
}
