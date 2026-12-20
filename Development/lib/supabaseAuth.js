import { createClient } from '@supabase/supabase-js'

// Used ONLY for signInWithPassword. Signing a user in makes a client act as that
// user, so this must never be the shared database client in lib/supabase.js.
const supabaseAuth = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } }
)

export default supabaseAuth