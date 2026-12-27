import { redirect } from 'next/navigation';
import { session } from './session';

export async function current() {
  return session();
}

export async function requireTeacher() {
  const me = await session();
  if (!me) redirect('/login');
  if (me.role !== 'teacher') redirect('/catalogue');
  return me;
}

export async function requireAny() {
  const me = await session();
  if (!me) redirect('/login');
  return me;
}
