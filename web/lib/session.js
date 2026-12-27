import { cookies } from 'next/headers';
import { COOKIE_NAME, cookieOptions, makeToken, readToken, roleFor } from './token.js';

export { COOKIE_NAME, cookieOptions, makeToken, roleFor };

export async function session() {
  const jar = await cookies();
  return readToken(jar.get(COOKIE_NAME)?.value);
}
