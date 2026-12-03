import type { User } from '@supabase/supabase-js'
import { createSupabaseServerClient } from '@/lib/supabase-server'
import { AppError } from '@/lib/errors'

// Session user for the members routes, or a 401 AppError.
export async function sessionUser(): Promise<User> {
  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new AppError('Unauthorized', 401)
  return user
}

export async function sessionUserId(): Promise<string> {
  return (await sessionUser()).id
}

// The inviter as invitation emails name them.
export function actorOf(user: User): { id: string; name: string | null } {
  const name = (user.user_metadata as Record<string, unknown> | undefined)?.full_name
  return { id: user.id, name: typeof name === 'string' && name.trim() ? name.trim() : null }
}

// This site's origin, for the links in invitation emails.
export function requestOrigin(req: Request): string {
  return new URL(req.url).origin
}
