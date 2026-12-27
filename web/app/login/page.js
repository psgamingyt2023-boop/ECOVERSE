import { redirect } from 'next/navigation';
import { session } from '@/lib/session';
import LoginForm from './LoginForm';

export const metadata = { title: 'Sign in — School library records' };

export default async function LoginPage() {
  const me = await session();
  if (me) redirect(me.role === 'teacher' ? '/books' : '/catalogue');

  return (
    <main className="gate">
      <div className="gate-card">
        <p className="gate-school">School</p>
        <h1 className="gate-title">Library records</h1>
        <LoginForm />
        <p className="gate-note">
          Staff sign in to add books, issue them and see the records. Students sign in to look up
          what the library has.
        </p>
      </div>
    </main>
  );
}
