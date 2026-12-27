'use client';

import { useActionState } from 'react';
import { loginAction } from '@/app/actions';

export default function LoginForm() {
  const [state, formAction, pending] = useActionState(loginAction, {});

  return (
    <form action={formAction} className="stack" autoComplete="off">
      <label className="field">
        <span>Username</span>
        <input name="username" type="text" autoCapitalize="off" autoCorrect="off" spellCheck="false" required />
      </label>
      <label className="field">
        <span>Password</span>
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      {state?.error ? <p className="msg msg-bad" role="status">{state.error}</p> : null}
      <button className="btn btn-primary" type="submit" disabled={pending}>
        {pending ? 'Checking…' : 'Sign in'}
      </button>
    </form>
  );
}
