'use server'

import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { createSupabaseServerClient } from '@/lib/supabase-server'
import { clientIp, emailRateKey, enforceRateLimit, ipRateKey, rateLimitReached, RateLimitError } from '@/lib/rateLimit'
import { safeNext } from '@/lib/safeRedirect'

const WRONG_LOGIN = 'Wrong email or password.'
const TOO_MANY = 'Too many sign-in attempts. Wait a while and try again.'

export type AuthState = {
  error: string | null
  mode: 'login' | 'signup'
}

export async function signIn(
  prevState: AuthState,
  formData: FormData
): Promise<AuthState> {
  const email = formData.get('email')
  const password = formData.get('password')

  if (!email || typeof email !== 'string' || !email.trim()) {
    return { ...prevState, error: 'Enter a valid email address.' }
  }
  if (!password || typeof password !== 'string' || password.length < 6) {
    return { ...prevState, error: 'Password must be at least 6 characters.' }
  }

  // Limits (lib/rateLimit.ts). Supabase's own limit sees this server's IP, not
  // the visitor's, so it can't tell attackers apart: the app limits instead.
  //   - every attempt, per visitor IP (IPv6 per /64);
  //   - failed attempts, per email address. Only failures count, so someone
  //     else trying an address can't lock its owner out with right passwords.
  const emailKey = emailRateKey(email)
  try {
    await enforceRateLimit(ipRateKey(clientIp(await headers())), 'login_ip')
    if (await rateLimitReached(emailKey, 'login_email_failed')) throw new RateLimitError('login_email_failed')
  } catch (err) {
    if (err instanceof RateLimitError) return { ...prevState, error: TOO_MANY }
    throw err
  }

  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  })

  if (error) {
    // One message for every failure: Supabase's own text ("Email not
    // confirmed", …) would tell a stranger which addresses have a login.
    console.warn('[signIn] failed:', error.code ?? error.status, error.message)
    try {
      await enforceRateLimit(emailKey, 'login_email_failed')
    } catch (err) {
      if (!(err instanceof RateLimitError)) throw err
    }
    return { ...prevState, error: error.status === 429 ? TOO_MANY : WRONG_LOGIN }
  }

  redirect(safeNext(formData.get('next')))
}

// Supabase's own signup stays CLOSED (security hardening M1): the dashboard
// switch "Allow new users to sign up" must stay OFF, or the public anon key
// can hit /auth/v1/signup directly. Open signup for User accounts goes through
// app/signup (lib/signup.ts), which creates the login with the admin API, rate
// limited and with email confirmation. This old action still only refuses.
export async function signUp(prevState: AuthState): Promise<AuthState> {
  return {
    ...prevState,
    mode: 'login',
    error: 'Sign-up is closed. Contact the administrator to get an account.',
  }
}
