import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase-server'
import { adminDb } from '@/lib/feeds'
import { previewAccountInvite } from '@/lib/accountMembers'
import { ROLE_LABEL } from '@/app/components/shell/nav'
import { AcceptForm } from './AcceptForm'
import '../../auth/invite/invite.css'

// An invite to an account for someone who already has a login
// (lib/accountMembers.ts). Shows what it is and asks for a click: a link
// preview or prefetch must not use up the invite.
export default async function AcceptInvitePage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams
  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await getSessionUser(supabase)
  if (!user) redirect(`/login?next=${encodeURIComponent(`/invite/accept?token=${token ?? ''}`)}`)

  const invite = await previewAccountInvite(adminDb(), user, token)

  return (
    <main className="iv">
      <div className="iv-card card">
        <span className="iv-brand">Kompara</span>
        {!invite.ok ? (
          <>
            <h1>Can&rsquo;t accept the invitation</h1>
            <p className="iv-muted">{invite.problem}</p>
            <Link href="/" className="link">
              Go to the app
            </Link>
          </>
        ) : (
          <>
            <h1>Join {invite.accountName}</h1>
            <p className="iv-muted">
              You&rsquo;re invited to work in {invite.accountName} as {ROLE_LABEL[invite.role].toLowerCase()}. You&rsquo;ll
              see its shops and feeds next to your own. Your login stays the same.
            </p>
            <AcceptForm token={token!} />
          </>
        )}
      </div>
    </main>
  )
}
