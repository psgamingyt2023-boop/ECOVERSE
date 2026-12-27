import { redirect } from 'next/navigation';
import { session } from '@/lib/session';

export default async function Home() {
  const me = await session();
  if (!me) redirect('/login');
  redirect(me.role === 'teacher' ? '/books' : '/catalogue');
}
