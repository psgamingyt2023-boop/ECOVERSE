'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const TEACHER = [
  ['/books', 'Books'],
  ['/issue', 'Issue'],
  ['/records', 'Records'],
  ['/import', 'Import'],
  ['/catalogue', 'Catalogue']
];

const STUDENT = [['/catalogue', 'Catalogue']];

export default function Nav({ teacher }) {
  const path = usePathname();
  const links = teacher ? TEACHER : STUDENT;

  return (
    <nav className="tabs wrap" aria-label="Sections">
      {links.map(([href, label]) => (
        <Link
          key={href}
          href={href}
          className={'tab' + (path === href ? ' tab-on' : '')}
          aria-current={path === href ? 'page' : undefined}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
