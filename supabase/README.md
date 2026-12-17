# Setting up the shared database

The app runs on this browser with nothing set up. This folder is what turns it
into one library shared by every PC in the school.

## What you need

A free Supabase project (supabase.com). One project is enough for the whole
school. No card is needed for the free tier.

## Steps

1. **Create the project.** Dashboard → New project. Pick a region close to the
   school (Mumbai or Singapore). Wait for it to finish provisioning.

2. **Create the tables.** Dashboard → SQL Editor → New query, paste the whole of
   `schema.sql`, and Run. It creates the two tables, the rule that stops a book
   being issued when no copy is free, the view that works out how many copies
   are free, and the access policies. Running it twice is safe.

3. **Create the shared login.** This is the account the web page signs in with,
   and it is what actually protects the records.
   Dashboard → Authentication → Users → Add user → Create new user. Use an email
   you control (it is never emailed, it is only a username) and a password. Tick
   "Auto Confirm User" so it can sign in immediately.

   Give that password to the teachers. Do not reuse the BPS / LIB2026 screen
   password for it.

4. **Fill in the app.** In `assets/storage.js`, at the top:

   ```js
   var REMOTE = {
     url: 'https://YOUR-PROJECT.supabase.co',
     anonKey: 'YOUR-ANON-KEY',
     login: { email: 'the-email-from-step-3', password: 'the-password-from-step-3' }
   };
   ```

   Both the URL and the anon key are on Dashboard → Project Settings → API.
   The anon key is the "publishable" one. Never paste the `service_role` key
   into this file: that one bypasses every policy and would hand the whole
   database to anyone who views the page source.

5. **Publish.** Commit and push. The site works the same way; the footer now
   says "Shared database" instead of "Saved in this browser".

## What each PC sees

Every PC loads the books and issues from the database when the page opens, and
re-checks every 15 seconds while the tab is in front, so a book added on one PC
appears on the others without anyone reloading. Nothing is stored on the PC
itself, so a wiped or replaced machine loses nothing.

## What the anon key actually allows

The anon key is printed in the page source of a public site, by design. It is
not a secret, so the database policies are what decide what it can do.

- With the **signed-in** policies in `schema.sql` (the default), the anon key on
  its own can read and write nothing. A request needs the access token that only
  comes from the email and password in step 3. Someone who reads the page source
  gets the anon key and the password is *also* in that same file, so treat the
  page source as holding both.
- With the **anon** policies (commented out in `schema.sql`), anyone who reads
  the page source can read every student record, add and change books, and
  return issues with a single curl command, with no password at all.

Either way, anyone who can read `assets/storage.js` on the live site can read
the password in it. That is why the password should be one used for nothing
else, and why it should be changed (in the dashboard, then in the file) if the
site ever becomes more public than intended.

## If the records matter more than the convenience

The only way to make the password genuinely secret is to stop shipping it: put
the database behind a small server (a Supabase Edge Function or any serverless
function) that holds the service key, and have the page call that instead of the
database. The screens would not change; only the adapter in `assets/storage.js`
would. Worth doing before the records hold anything a parent would object to
being public.

## Free tier limits

500 MB database and 5 GB bandwidth a month. A school library's worth of text
records is a few hundred kilobytes, so this is not a constraint. A project that
is idle for a week is paused; the first visit after that takes a few seconds to
wake it.
