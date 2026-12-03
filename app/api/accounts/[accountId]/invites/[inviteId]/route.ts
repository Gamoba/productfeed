import { NextResponse } from 'next/server'
import { adminDb } from '@/lib/feeds'
import { cancelAccountInvite, resendAccountInvite } from '@/lib/accountMembers'
import { enforceRateLimit } from '@/lib/rateLimit'
import { errorResponse } from '@/lib/errors'
import { logActivity } from '@/lib/activity'
import { actorOf, requestOrigin, sessionUser } from '../../members/_shared'

type Ctx = { params: Promise<{ accountId: string; inviteId: string }> }

// Invites to people who already have a login (account_invites). Owners and
// admins only; an owner invitation only by an owner (lib/accountMembers.ts).

// POST — send the invitation again, with a new link (the old one stops working).
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { accountId, inviteId } = await params
    const user = await sessionUser()
    await enforceRateLimit(user.id, 'account_invite')
    const db = adminDb()
    const result = await resendAccountInvite(db, actorOf(user), accountId, inviteId, requestOrigin(req))
    await logActivity(db, { user, accountId, area: 'Access', action: 'Invitation sent again', after: result.email })
    return NextResponse.json(result)
  } catch (err) {
    return errorResponse(err, 'POST /api/accounts/[accountId]/invites/[inviteId]')
  }
}

// DELETE — withdraw the invitation.
export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const { accountId, inviteId } = await params
    const user = await sessionUser()
    const db = adminDb()
    const email = await cancelAccountInvite(db, user.id, accountId, inviteId)
    await logActivity(db, { user, accountId, area: 'Access', action: 'Invitation withdrawn', before: email })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err, 'DELETE /api/accounts/[accountId]/invites/[inviteId]')
  }
}
