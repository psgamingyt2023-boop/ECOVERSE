'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { COOKIE_NAME, cookieOptions, makeToken, roleFor, session } from '@/lib/session';
import {
  LibraryError, addBook, addCopy, issueBook, removeCopy, returnIssue
} from '@/lib/library';

function text(formData, name) {
  const value = formData.get(name);
  return typeof value === 'string' ? value : '';
}

async function teacherOnly() {
  const me = await session();
  if (!me || me.role !== 'teacher') {
    return { error: 'Sign in as staff to change anything.' };
  }
  return null;
}

/* --------------------------------------------------------------- login */

export async function loginAction(_prev, formData) {
  const role = roleFor(text(formData, 'username'), text(formData, 'password'));
  if (!role) {
    return { error: 'That username and password do not match.' };
  }
  const jar = await cookies();
  jar.set(COOKIE_NAME, makeToken(role), cookieOptions());
  redirect(role === 'teacher' ? '/books' : '/catalogue');
}

export async function logoutAction() {
  const jar = await cookies();
  jar.delete(COOKIE_NAME);
  redirect('/login');
}

/* --------------------------------------------------------------- books */

export async function addBookAction(_prev, formData) {
  const denied = await teacherOnly();
  if (denied) return denied;
  try {
    const book = await addBook({
      title: text(formData, 'title'),
      author: text(formData, 'author'),
      category: text(formData, 'category'),
      shelf: text(formData, 'shelf'),
      cost: text(formData, 'cost'),
      supplier: text(formData, 'supplier'),
      boughtOn: text(formData, 'boughtOn'),
      copies: text(formData, 'copies')
    });
    revalidatePath('/books');
    return { ok: true, message: `Saved as ${book.code}.` };
  } catch (err) {
    if (err instanceof LibraryError) return { error: err.message };
    throw err;
  }
}

export async function copiesAction(formData) {
  const denied = await teacherOnly();
  if (denied) return denied;
  const id = text(formData, 'id');
  const direction = text(formData, 'direction');
  try {
    const result = direction === 'down' ? await removeCopy(id) : await addCopy(id);
    revalidatePath('/books');
    return { ok: true, message: `${result.code} now has ${result.copies} copies.` };
  } catch (err) {
    if (err instanceof LibraryError) return { error: err.message };
    throw err;
  }
}

/* -------------------------------------------------------------- issues */

export async function issueAction(_prev, formData) {
  const denied = await teacherOnly();
  if (denied) return denied;
  try {
    await issueBook({
      bookId: text(formData, 'bookId'),
      studentName: text(formData, 'studentName'),
      studentClass: text(formData, 'studentClass'),
      studentSection: text(formData, 'studentSection'),
      issueDate: text(formData, 'issueDate'),
      dueDate: text(formData, 'dueDate')
    });
    revalidatePath('/records');
    revalidatePath('/issue');
    revalidatePath('/books');
    return { ok: true, message: 'Issued. It is on the Records tab now.' };
  } catch (err) {
    if (err instanceof LibraryError) return { error: err.message };
    throw err;
  }
}

export async function returnAction(formData) {
  const denied = await teacherOnly();
  if (denied) return denied;
  await returnIssue(text(formData, 'id'));
  revalidatePath('/records');
  revalidatePath('/books');
  revalidatePath('/catalogue');
  return { ok: true };
}
