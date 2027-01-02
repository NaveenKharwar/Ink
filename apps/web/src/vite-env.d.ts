/// <reference types="vite/client" />

// Local development reads these from the repo's .env. The container supplies window.__INK_CONFIG__.
declare const __SUPABASE_URL__: string;
declare const __SUPABASE_ANON_KEY__: string;

interface Window {
  __INK_CONFIG__?: {
    supabaseUrl?: string;
    supabaseAnonKey?: string;
    version?: string;
  };
}
