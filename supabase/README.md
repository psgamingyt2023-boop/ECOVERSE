# Setting up the shared database

The app runs on this browser with nothing set up. This folder is what turns it
into one library shared by every PC in the school, without putting the records
within reach of anyone who reads the page source.

## How access works

```
browser  --(publishable key + staff password)-->  Edge Function  --(secret key)-->  database
```

- The browser only ever talks to the function. It holds the publishable key,
  which is public by design, and nothing else.
- The function holds the secret key, checks the staff password itself, and is
  the only thing that touches the tables.
- Row level security is on with no policies at all, so the publishable key can
  read nothing and write nothing. A request straight to the tables with that key
  comes back `permission denied`, whatever it asks for.
- The staff password is not in the web page. A wrong password fails at the
  server. Someone reading `assets/storage.js` learns nothing that gets them in.

## What you need

A free Supabase project (supabase.com), and the Supabase CLI on the machine you
deploy from. No card is needed for the free tier.

## Steps

1. **Create the project.** Dashboard → New project. Pick the closest region
   (Mumbai or Singapore for India). Wait for provisioning.

2. **Create the tables.** Dashboard → SQL Editor → New query, paste the whole of
   `schema.sql`, Run. It creates both tables, the rule that stops a book being
   issued when no copy is free, the view that derives how many copies are free,
   and it locks the tables down. Running it twice is safe.

3. **Deploy the function.**

   ```sh
   supabase login
   supabase link --project-ref YOUR-PROJECT-REF
   supabase functions deploy library --project-ref YOUR-PROJECT-REF --no-verify-jwt
   ```

   `--no-verify-jwt` is deliberate: the function does its own session check, and
   every route except `/login` refuses a request without a valid one.

4. **Set the staff login.** Dashboard → Edge Functions → Secrets (or
   `supabase secrets set`):

   ```
   STAFF_USER      BPS
   STAFF_PASSWORD  LIB2026          (change this to whatever you want)
   STAFF_SECRET    a long random string, at least 32 characters
   ```

   `STAFF_PASSWORD` is the password staff type. `STAFF_SECRET` signs the session
   token; it is never shown to anyone and never leaves the server.
   `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are supplied by Supabase
   automatically — do not add them yourself.

5. **Point the app at it.** In `assets/storage.js`:

   ```js
   var REMOTE = {
     url: 'https://YOUR-PROJECT.supabase.co',
     functionName: 'library',
     anonKey: 'YOUR-PUBLISHABLE-KEY'
   };
   ```

   The URL and the publishable key are on Dashboard → Project Settings → API
   Keys. Never put the `service_role` / secret key in this file: it bypasses
   every rule and would hand the whole database to anyone who views the page.

6. **Publish.** Commit and push. The footer changes from "Saved in this browser"
   to "Shared database", and each PC re-reads the records every 15 seconds while
   its tab is in front, so a book added on one PC appears on the others without
   a reload.

## Who should have the staff password

One shared password means everyone who has it looks the same in the records, so
give it only to the staff who actually issue books, and change it in the function
secrets when someone leaves.

## What each PC sees

Every PC loads the books and issues from the database when the page opens, and
re-checks every 15 seconds while the tab is in front. Nothing is stored on the PC
itself, so a wiped or replaced machine loses nothing. Signing out clears the
session for that tab; the session also expires on its own after 12 hours.

## What is still true even with this setup

- The records are only as private as the staff password. There is one shared
  login, by design, so anyone with the password sees every student record.
- Traffic is HTTPS, and the database is not reachable from the browser at all,
  but a person who knows the password can read the records from anywhere.
- If the records ever need to be per-teacher, with an audit trail of who changed
  what, that is a different design: individual accounts, and the function
  recording which account made each change. Worth doing before the library has
  more than a few hundred records.

## Free tier limits

500 MB database and 5 GB bandwidth a month. A school library's worth of text
records is a few kilobytes, so this is not a constraint. A project that is idle
for a week is paused; the first visit after that takes a few seconds to wake it.
