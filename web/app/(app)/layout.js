import { requireAny } from '@/lib/auth';
import { logoutAction } from '@/app/actions';
import Nav from './Nav';

export default async function AppLayout({ children }) {
  const me = await requireAny();
  const teacher = me.role === 'teacher';

  return (
    <>
      <header className="masthead">
        <div className="wrap masthead-inner">
          <div>
            <p className="school">School</p>
            <h1>Library records</h1>
          </div>
          <form action={logoutAction}>
            <button className="link-btn" type="submit">Sign out</button>
          </form>
        </div>
        <Nav teacher={teacher} />
      </header>
      <main className="wrap main">{children}</main>
      <footer className="wrap foot">
        <p>{teacher ? 'Staff view: books, issues and records.' : 'Student view: looking up only. Nothing here can be changed.'}</p>
      </footer>
    </>
  );
}
