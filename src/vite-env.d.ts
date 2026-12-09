/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of the backend API. Defaults to `/api`. */
  readonly VITE_API_URL?: string
  /** GoatCounter site code (subdomain), e.g. `countries-com`. Empty = off. */
  readonly VITE_GOATCOUNTER_SITE?: string
  /** Set to `1` to send counts from localhost while testing. */
  readonly VITE_GOATCOUNTER_ALLOW_LOCAL?: string
  /** Supabase project URL (magic-link auth). Empty = sign-in hidden. */
  readonly VITE_SUPABASE_URL?: string
  /** Supabase anon/public key. */
  readonly VITE_SUPABASE_ANON_KEY?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
