'use server'

import { createSupabaseServerClient } from '@/lib/supabase-server'
import { adminDb } from '@/lib/feeds'
import { clientMessage } from '@/lib/errors'
import { acceptAccountInvite } from '@/lib/accountMembers'
import { rememberCurrentAccount } from '@/lib/currentAccount'

// Accepts an account invite (lib/accountMembers.ts) for the signed-in user.
// getUser(), not the cached claims: joining an account is a sensitive step.
export async function acceptInviteAction(token: string): Promise<{ error?: string }> {
  try {
    const supabase = await createSupabaseServerClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { error: 'Sign in again.' }
    const accountId = await acceptAccountInvite(adminDb(), user, token)
    await rememberCurrentAccount(accountId)
    return {}
  } catch (err) {
    return { error: clientMessage(err, 'acceptInviteAction') }
  }
}
