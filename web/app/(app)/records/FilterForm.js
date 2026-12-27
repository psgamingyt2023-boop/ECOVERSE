'use client';

import { useRef } from 'react';

/*
 * Two pickers, one form. They submit together, so the year and the class always
 * apply as a pair, and the page works without JavaScript because the Show
 * button is a plain submit.
 */
export default function FilterForm({ years, classes, year, klass, status }) {
  const form = useRef(null);

  return (
    <form className="picks" method="get" action="/records" ref={form}>
      <input type="hidden" name="status" value={status} />
      <label className="pick">
        <span>Year</span>
        <select name="year" defaultValue={year} onChange={() => form.current?.requestSubmit()}>
          <option value="all">All years</option>
          {years.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </label>
      <label className="pick">
        <span>Class</span>
        <select name="klass" defaultValue={klass} onChange={() => form.current?.requestSubmit()}>
          <option value="all">All classes</option>
          {classes.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </label>
      <button className="btn" type="submit">Show</button>
    </form>
  );
}
