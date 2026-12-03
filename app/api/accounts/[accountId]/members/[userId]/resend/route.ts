import { NextResponse } from 'next/server'
import { adminDb } from '@/lib/feeds'
import { resendMemberInvite } from '@/lib/accountMembers'
import { enforceRateLimit } from '@/lib/rateLimit'
import { errorResponse } from '@/lib/errors'
import { logActivity } from '@/lib/activity'
import { requestOrigin, sessionUser } from '../../_shared'

type Ctx = { params: Promise<{ accountId: string; userId: string }> }

// POST — email the invitation again to someone invited who never signed in.
// The link goes to their address only; nothing is returned to the inviter.
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { accountId, userId } = await params
    const user = await sessionUser()
    await enforceRateLimit(user.id, 'account_invite')
    const db = adminDb()
    const email = await resendMemberInvite(db, user.id, accountId, userId, requestOrigin(req))
    await logActivity(db, { user, accountId, area: 'Access', action: 'Invitation sent again', after: email })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err, 'POST /api/accounts/[accountId]/members/[userId]/resend')
  }
}
