'use client';

import { useActionState } from 'react';
import { addBookAction } from '@/app/actions';
import { TYPES } from '@/lib/constants';

export default function BookForm() {
  const [state, formAction, pending] = useActionState(addBookAction, {});

  return (
    <form action={formAction} className="card stack">
      <div className="grid2">
        <label className="field">
          <span>Title</span>
          <input name="title" type="text" required maxLength={200} />
        </label>
        <label className="field">
          <span>Author</span>
          <input name="author" type="text" required maxLength={120} />
        </label>
        <label className="field">
          <span>Type</span>
          <input name="category" type="text" list="book-types" required maxLength={40} placeholder="e.g. Story" />
          <datalist id="book-types">
            {TYPES.map((type) => <option key={type} value={type} />)}
          </datalist>
        </label>
        <label className="field">
          <span>Shelf number</span>
          <input name="shelf" type="text" required maxLength={20} placeholder="e.g. A-3" />
        </label>
        <label className="field">
          <span>Cost to school (₹)</span>
          <input name="cost" type="text" inputMode="decimal" maxLength={12} placeholder="can be left blank" />
        </label>
        <label className="field">
          <span>Bought from</span>
          <input name="supplier" type="text" maxLength={80} placeholder="can be left blank" />
        </label>
        <label className="field">
          <span>Purchased on</span>
          <input name="boughtOn" type="date" />
        </label>
        <label className="field">
          <span>Copies</span>
          <input name="copies" type="number" min="1" max="999" defaultValue="1" required />
        </label>
      </div>
      {state?.error ? <p className="msg msg-bad" role="status">{state.error}</p> : null}
      {state?.ok ? <p className="msg msg-good" role="status">{state.message}</p> : null}
      <button className="btn btn-primary" type="submit" disabled={pending}>
        {pending ? 'Saving…' : 'Save book'}
      </button>
    </form>
  );
}
