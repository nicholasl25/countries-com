import { createClient, type Session, type SupabaseClient, type User } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const authEnabled = Boolean(url && anonKey)

export const supabase: SupabaseClient | null = authEnabled
  ? createClient(url!, anonKey!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null

const ANON_KEY = 'countries-com:anon-id'

/** Stable anonymous id for score posts (survives reloads on this browser). */
export function anonId(): string {
  try {
    const existing = localStorage.getItem(ANON_KEY)
    if (existing) return existing
    const id = crypto.randomUUID()
    localStorage.setItem(ANON_KEY, id)
    return id
  } catch {
    return crypto.randomUUID()
  }
}

export type AuthState = {
  ready: boolean
  session: Session | null
  user: User | null
}

export function useAuth(): AuthState {
  const [ready, setReady] = useState(!supabase)
  const [session, setSession] = useState<Session | null>(null)

  useEffect(() => {
    if (!supabase) return
    let cancelled = false
    supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return
      setSession(data.session)
      setReady(true)
    })
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next)
      setReady(true)
    })
    return () => {
      cancelled = true
      data.subscription.unsubscribe()
    }
  }, [])

  return { ready, session, user: session?.user ?? null }
}

export async function accessToken(): Promise<string | null> {
  if (!supabase) return null
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token ?? null
}

function redirectTo(): string {
  return window.location.origin
}

export async function signInWithPassword(
  email: string,
  password: string,
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Sign-in is not configured.' }
  const { error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  })
  return { error: error?.message ?? null }
}

export async function signUpWithPassword(
  email: string,
  password: string,
): Promise<{ error: string | null; needsConfirm: boolean }> {
  if (!supabase) return { error: 'Sign-in is not configured.', needsConfirm: false }
  const { data, error } = await supabase.auth.signUp({
    email: email.trim(),
    password,
    options: { emailRedirectTo: redirectTo() },
  })
  if (error) return { error: error.message, needsConfirm: false }
  // No session yet → email confirmation is required.
  return { error: null, needsConfirm: !data.session }
}

export async function resetPassword(email: string): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Sign-in is not configured.' }
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: `${redirectTo()}/`,
  })
  return { error: error?.message ?? null }
}

export async function signOut(): Promise<void> {
  await supabase?.auth.signOut()
}
