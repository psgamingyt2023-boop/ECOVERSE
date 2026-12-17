// Supabase Edge Function entry point.
//
// Deno.serve is the whole file: all the work is in handler.js, which is plain
// JavaScript so it can also be exercised outside Deno.
//
// Deploy (see supabase/README.md):
//   supabase functions deploy library --project-ref <ref> --no-verify-jwt
//
// Secrets the function needs (Dashboard → Edge Functions → Secrets, or
// `supabase secrets set`):
//   STAFF_USER, STAFF_PASSWORD, STAFF_SECRET
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are supplied by Supabase itself.

import { handle } from './handler.js';

Deno.serve((request) => handle(request, Deno.env.toObject()));
