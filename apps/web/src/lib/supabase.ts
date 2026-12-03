import { createClient } from "@supabase/supabase-js";

const url = window.__INK_CONFIG__?.supabaseUrl || __SUPABASE_URL__;
const anonKey = window.__INK_CONFIG__?.supabaseAnonKey || __SUPABASE_ANON_KEY__;

if (!url || !anonKey) {
  throw new Error("SUPABASE_URL and SUPABASE_ANON_KEY must be set");
}

export const supabase = createClient(url, anonKey, {
  auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});
