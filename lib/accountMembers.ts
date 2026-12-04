// Agency users: list, invite, change role and remove members of an account.
//
// Rules (who may do what):
//   - Every member may SEE the list.
//   - Owners and admins may invite, change roles and remove.
//   - Only an owner may grant or take away the owner role, or touch an owner.
//   - The last owner can't be demoted or removed: an account always has one.
//   - Nobody changes their own role or removes themselves here.
//   - Seats: accounts.seat_limit (migration 052) caps members, invited ones
//     included. NULL means no limit. How plans set it is still open
//     (GUIDELINES §8), so it is read, never hard-coded.
//
// Invites. The inviter never gets a link that signs anyone in (security fix,
// 3 Dec 2026: an owner could add someone else's unused login to their own
// account, ask for a sign-in link and take it over):
//   - New email: Supabase's invite email creates the login (login emails go
//     through its SMTP). The link lands on /auth/invite, where a password is
//     chosen. The login is marked with the inviting account (app_metadata),
//     and only that account may resend the invite or delete the login unused.
//   - Existing login: an account_invites row (migration 070) and an app email
//     with a one-time link to /invite/accept. They join only when they accept,
//     signed in with the invited address. If the email can't be sent, the
//     inviter gets that accept link instead; it signs nobody in.
//
// Takes the service-role client; callers check the session user first.

import { createHash, randomBytes } from 'crypto'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { AppError, dbError } from '@/lib/errors'
import { getAccountRole, type AccountRole } from '@/lib/accounts'
import { assertCanAddMember } from '@/lib/ops/limits'
import { emailName, sendEmail } from '@/lib/email'

export type MemberRow = {
  userId: string
  email: string
  name: string | null
  role: AccountRole
  joinedAt: string
  /** null = invited, has never signed in. */
  lastSignInAt: string | null
}

export type AccountUsers = {
  account: { id: string; name: string; seatLimit: number | null }
  myRole: AccountRole
  me: string
  members: MemberRow[]
  /** Invites to existing logins, not yet accepted (expired ones included). */
  invites: PendingInvite[]
}

export const ROLES: AccountRole[] = ['owner', 'admin', 'member']
export const isRole = (v: unknown): v is AccountRole => typeof v === 'string' && (ROLES as string[]).includes(v)
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const canManage = (r: AccountRole | null) => r === 'owner' || r === 'admin'

async function requireRole(db: SupabaseClient, userId: string, accountId: string): Promise<AccountRole> {
  const role = await getAccountRole(db, userId, accountId)
  if (!role) throw new AppError('The account does not exist', 404)
  return role
}

export async function listAccountUsers(db: SupabaseClient, userId: string, accountId: string): Promise<AccountUsers> {
  const myRole = await requireRole(db, userId, accountId)
  const [{ data: account, error: aErr }, { data: rows, error: mErr }, invites] = await Promise.all([
    db.from('accounts').select('id, name, seat_limit').eq('id', accountId).single(),
    db.rpc('account_member_profiles', { p_account_id: accountId }),
    listOpenInvites(db, accountId),
  ])
  if (aErr) dbError('listAccountUsers account', aErr)
  if (mErr) dbError('listAccountUsers members', mErr)
  const a = account as { id: string; name: string; seat_limit: number | null }
  return {
    account: { id: a.id, name: a.name, seatLimit: a.seat_limit },
    myRole,
    me: userId,
    members: ((rows ?? []) as Record<string, unknown>[]).map((r) => ({
      userId: String(r.user_id),
      email: String(r.email ?? ''),
      name: (r.full_name as string | null) ?? null,
      role: r.role as AccountRole,
      joinedAt: String(r.joined_at),
      lastSignInAt: (r.last_sign_in_at as string | null) ?? null,
    })),
    invites,
  }
}

export type PendingInvite = {
  id: string
  email: string
  role: AccountRole
  createdAt: string
  expiresAt: string
}

// 'emailed': the invitation went to the address. 'link': the address already
// has a login but the email could not be sent; the inviter passes on a link
// that only works when signed in as that address (never a sign-in link).
export type InviteResult = { kind: 'emailed'; email: string } | { kind: 'link'; email: string; link: string }

const INVITE_DAYS = 7
const hash = (t: string) => createHash('sha256').update(t).digest('hex')

// app_metadata key naming the account whose invite created the login.
const INVITED_BY = 'invited_by_account'

const ROLE_NAME: Record<AccountRole, string> = { owner: 'an owner', admin: 'an admin', member: 'a member' }

const acceptUrl = (origin: string, token: string) => `${origin}/invite/accept?token=${token}`
const passwordUrl = (origin: string) => `${origin}/auth/invite`

export async function inviteUser(
  db: SupabaseClient,
  actor: { id: string; name?: string | null },
  accountId: string,
  input: { email: unknown; name?: unknown; role: unknown },
  origin: string
): Promise<InviteResult> {
  const actorRole = await requireRole(db, actor.id, accountId)
  if (!canManage(actorRole)) throw new AppError('Only owners and admins can invite users', 403)

  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : ''
  if (!EMAIL_RE.test(email)) throw new AppError('Enter a valid email address')
  if (!isRole(input.role)) throw new AppError('Invalid role')
  if (input.role === 'owner' && actorRole !== 'owner') throw new AppError('Only an owner can make others owner', 403)
  const role = input.role
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 120) : ''

  const [{ data: acc, error: accErr }, { count, error: countErr }, { data: open, error: openErr }] = await Promise.all([
    db.from('accounts').select('name, seat_limit').eq('id', accountId).single(),
    db.from('account_members').select('user_id', { count: 'exact', head: true }).eq('account_id', accountId),
    db.from('account_invites').select('email, expires_at').eq('account_id', accountId).is('used_at', null),
  ])
  if (accErr) dbError('inviteUser account', accErr)
  if (countErr) dbError('inviteUser count', countErr)
  if (openErr) dbError('inviteUser open invites', openErr)
  const a = acc as { name: string; seat_limit: number | null }
  // Open invites hold a seat too (not the one being replaced, nor expired ones).
  const now = new Date()
  const held = ((open ?? []) as { email: string; expires_at: string }[]).filter(
    (i) => i.email.toLowerCase() !== email && new Date(i.expires_at) > now
  ).length
  const seats = (count ?? 0) + held
  // The plan's user limit (lib/ops/limits.ts), then any manual seat_limit.
  await assertCanAddMember(db, accountId, seats)
  if (a.seat_limit !== null && seats >= a.seat_limit) {
    throw new AppError(`All ${a.seat_limit} seats are used. Remove a user or upgrade the plan.`)
  }

  const { data: existingId, error: lookupErr } = await db.rpc('auth_user_id_by_email', { p_email: email })
  if (lookupErr) dbError('inviteUser lookup', lookupErr)

  // Already has a login: they are asked, and join only when they accept.
  if (existingId) {
    const { data: already, error: aErr } = await db
      .from('account_members')
      .select('user_id')
      .eq('account_id', accountId)
      .eq('user_id', existingId as string)
      .maybeSingle()
    if (aErr) dbError('inviteUser member check', aErr)
    if (already) throw new AppError('The user already has access')
    return issueInvite(db, actor, accountId, a.name, email, role, origin)
  }

  // New login: Supabase emails the invite (login emails go through its SMTP),
  // so the link reaches only the address's owner. The membership is added now,
  // so the seat is held and the row shows as "Invited" until they sign in.
  const { data, error: invErr } = await db.auth.admin.inviteUserByEmail(email, {
    redirectTo: passwordUrl(origin),
    data: name ? { full_name: name } : undefined,
  })
  if (invErr || !data?.user) {
    console.error('[inviteUser] inviteUserByEmail:', invErr)
    throw new AppError('The invitation email could not be sent. Try again.')
  }
  // Mark the login as made by this account (app_metadata: the user can't edit
  // it). Only that account may resend its invite or delete it unused.
  const { error: metaErr } = await db.auth.admin.updateUserById(data.user.id, {
    app_metadata: { ...(data.user.app_metadata ?? {}), [INVITED_BY]: accountId },
  })
  if (metaErr) dbError('inviteUser mark', metaErr)
  const { error: memberErr } = await db
    .from('account_members')
    .insert({ account_id: accountId, user_id: data.user.id, role })
  if (memberErr) dbError('inviteUser add new', memberErr)
  return { kind: 'emailed', email }
}

// A one-time invite for an existing login: replaces any open one for the
// address, stores only the token's hash and emails the link.
async function issueInvite(
  db: SupabaseClient,
  actor: { id: string; name?: string | null },
  accountId: string,
  accountName: string,
  email: string,
  role: AccountRole,
  origin: string
): Promise<InviteResult> {
  // Addresses are stored lower-cased (inviteUser), so eq is exact.
  const { error: delErr } = await db
    .from('account_invites')
    .delete()
    .eq('account_id', accountId)
    .eq('email', email)
    .is('used_at', null)
  if (delErr) dbError('issueInvite replace', delErr)
  const token = randomBytes(32).toString('base64url')
  const { error } = await db.from('account_invites').insert({
    account_id: accountId,
    email,
    role,
    token_hash: hash(token),
    invited_by: actor.id,
    expires_at: new Date(Date.now() + INVITE_DAYS * 86400_000).toISOString(),
  })
  if (error) dbError('issueInvite insert', error)

  const link = acceptUrl(origin, token)
  const account = emailName(accountName, 'an account')
  const by = emailName(actor.name)
  const sent = await sendEmail({
    to: [email],
    subject: `You're invited to ${account} on Kompara`,
    paragraphs: [
      `${by ? `${by} has invited you` : 'You are invited'} to work in ${account} on Kompara, as ${ROLE_NAME[role]}.`,
      `Sign in with this email address and open the link below to accept. It works once and for ${INVITE_DAYS} days. Nothing changes until you accept.`,
    ],
    button: { label: 'Accept the invitation', url: link },
  })
  return sent ? { kind: 'emailed', email } : { kind: 'link', email, link }
}

// Sends the invitation again: Supabase's invite email, for a login this
// account created that was never used.
export async function resendMemberInvite(
  db: SupabaseClient,
  actorId: string,
  accountId: string,
  targetId: string,
  origin: string
): Promise<string> {
  const target = await loadTarget(db, actorId, accountId, targetId)
  if (target.lastSignInAt) throw new AppError('The user has already signed in and needs no invitation')
  if (!(await createdHere(db, targetId, accountId))) {
    throw new AppError('Only an invitation this account sent can be sent again. Remove the user and invite them again.', 403)
  }
  const { error } = await db.auth.admin.inviteUserByEmail(target.email, { redirectTo: passwordUrl(origin) })
  if (error) {
    console.error('[resendMemberInvite] inviteUserByEmail:', error)
    throw new AppError('The invitation email could not be sent. Try again later.')
  }
  return target.email
}

// True when this account created the login (by invite) and it belongs to no
// other account. Only then may the account act for the login as a whole.
// Without this, an owner could act on someone else's never-used login.
async function createdHere(db: SupabaseClient, userId: string, accountId: string): Promise<boolean> {
  const [{ data, error }, { count, error: countErr }] = await Promise.all([
    db.auth.admin.getUserById(userId),
    db.from('account_members').select('account_id', { count: 'exact', head: true }).eq('user_id', userId),
  ])
  if (error || countErr || !data?.user) return false
  return data.user.app_metadata?.[INVITED_BY] === accountId && count === 1
}

// ── Invites to existing logins (account_invites) ─────────────────────────────

type InviteRow = {
  id: string
  account_id: string
  email: string
  role: AccountRole
  expires_at: string
  used_at: string | null
}

async function listOpenInvites(db: SupabaseClient, accountId: string): Promise<PendingInvite[]> {
  const { data, error } = await db
    .from('account_invites')
    .select('id, email, role, created_at, expires_at')
    .eq('account_id', accountId)
    .is('used_at', null)
    .order('created_at', { ascending: true })
  // Before migration 070 the table doesn't exist: no invites to show.
  if (error) {
    console.error('[listOpenInvites]', error.message)
    return []
  }
  return ((data ?? []) as { id: string; email: string; role: AccountRole; created_at: string; expires_at: string }[]).map((r) => ({
    id: r.id,
    email: r.email,
    role: r.role,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
  }))
}

async function loadInvite(db: SupabaseClient, actorId: string, accountId: string, inviteId: string): Promise<InviteRow> {
  const actorRole = await requireRole(db, actorId, accountId)
  if (!canManage(actorRole)) throw new AppError('Only owners and admins can change invitations', 403)
  const { data, error } = await db
    .from('account_invites')
    .select('id, account_id, email, role, expires_at, used_at')
    .eq('id', inviteId)
    .eq('account_id', accountId)
    .maybeSingle<InviteRow>()
  if (error) dbError('loadInvite', error)
  if (!data || data.used_at) throw new AppError('The invitation does not exist', 404)
  if (data.role === 'owner' && actorRole !== 'owner') throw new AppError('Only an owner can change an owner invitation', 403)
  return data
}

export async function resendAccountInvite(
  db: SupabaseClient,
  actor: { id: string; name?: string | null },
  accountId: string,
  inviteId: string,
  origin: string
): Promise<InviteResult> {
  const inv = await loadInvite(db, actor.id, accountId, inviteId)
  const { data: acc, error } = await db.from('accounts').select('name').eq('id', accountId).single<{ name: string }>()
  if (error) dbError('resendAccountInvite account', error)
  return issueInvite(db, actor, accountId, acc!.name, inv.email, inv.role, origin)
}

export async function cancelAccountInvite(db: SupabaseClient, actorId: string, accountId: string, inviteId: string): Promise<string> {
  const inv = await loadInvite(db, actorId, accountId, inviteId)
  const { error } = await db.from('account_invites').delete().eq('id', inv.id).is('used_at', null)
  if (error) dbError('cancelAccountInvite', error)
  return inv.email
}

export type InvitePreview =
  | { ok: true; accountName: string; role: AccountRole }
  | { ok: false; problem: string }

// What the accept page shows. Reading never uses the invite up, so a link
// preview or prefetch can't accept it.
export async function previewAccountInvite(
  db: SupabaseClient,
  user: Pick<User, 'email'>,
  token: string | undefined
): Promise<InvitePreview> {
  if (!token) return { ok: false, problem: 'The invitation link does not work.' }
  const { data } = await db
    .from('account_invites')
    .select('email, role, expires_at, used_at, accounts(name)')
    .eq('token_hash', hash(token))
    .maybeSingle<{ email: string; role: AccountRole; expires_at: string; used_at: string | null; accounts: { name: string } | null }>()
  if (!data) return { ok: false, problem: 'The invitation link does not work. Ask for a new one.' }
  if (data.used_at) return { ok: false, problem: 'The invitation has already been used.' }
  if (new Date(data.expires_at) < new Date()) return { ok: false, problem: 'The invitation has expired. Ask for a new one.' }
  if ((user.email ?? '').toLowerCase() !== data.email.toLowerCase()) {
    return { ok: false, problem: `The invitation is for ${data.email}, but you're signed in as ${user.email}.` }
  }
  return { ok: true, accountName: data.accounts?.name ?? 'the account', role: data.role }
}

// The invited person accepts, signed in with the invited address. Claimed
// before the membership is added, so a link works once.
export async function acceptAccountInvite(
  db: SupabaseClient,
  user: Pick<User, 'id' | 'email'>,
  token: unknown
): Promise<string> {
  if (typeof token !== 'string' || !token) throw new AppError('The invitation link does not work.', 404)
  const { data, error } = await db
    .from('account_invites')
    .select('id, account_id, email, role, expires_at, used_at')
    .eq('token_hash', hash(token))
    .maybeSingle<InviteRow>()
  if (error) dbError('acceptAccountInvite read', error)
  if (!data) throw new AppError('The invitation link does not work. Ask for a new one.', 404)
  if (data.used_at) throw new AppError('The invitation has already been used.')
  if (new Date(data.expires_at) < new Date()) throw new AppError('The invitation has expired. Ask for a new one.')
  if ((user.email ?? '').toLowerCase() !== data.email.toLowerCase()) {
    throw new AppError(`The invitation is for ${data.email}. Sign in with that address.`, 403)
  }

  const { data: claimed, error: cErr } = await db
    .from('account_invites')
    .update({ used_at: new Date().toISOString(), used_by: user.id })
    .eq('id', data.id)
    .is('used_at', null)
    .select('id')
  if (cErr) dbError('acceptAccountInvite claim', cErr)
  if (!claimed?.length) throw new AppError('The invitation has already been used.')

  const { error: mErr } = await db
    .from('account_members')
    .insert({ account_id: data.account_id, user_id: user.id, role: data.role })
  // Already a member (added some other way meanwhile): nothing more to do.
  if (mErr && mErr.code !== '23505') dbError('acceptAccountInvite member', mErr)
  return data.account_id
}

export async function changeRole(
  db: SupabaseClient,
  actorId: string,
  accountId: string,
  targetId: string,
  role: unknown
): Promise<void> {
  if (!isRole(role)) throw new AppError('Invalid role')
  const target = await loadTarget(db, actorId, accountId, targetId)
  if (target.role === role) return
  if ((role === 'owner' || target.role === 'owner') && target.actorRole !== 'owner') {
    throw new AppError('Only an owner can change the owner role', 403)
  }
  if (target.role === 'owner') await assertNotLastOwner(db, accountId)
  const { error } = await db
    .from('account_members')
    .update({ role })
    .eq('account_id', accountId)
    .eq('user_id', targetId)
  if (error) dbError('changeRole', error)
}

export async function removeMember(
  db: SupabaseClient,
  actorId: string,
  accountId: string,
  targetId: string
): Promise<void> {
  const target = await loadTarget(db, actorId, accountId, targetId)
  if (target.role === 'owner') {
    if (target.actorRole !== 'owner') throw new AppError('Only an owner can remove an owner', 403)
    await assertNotLastOwner(db, accountId)
  }
  const { error } = await db.from('account_members').delete().eq('account_id', accountId).eq('user_id', targetId)
  if (error) dbError('removeMember', error)

  // An invite nobody accepted leaves a login with no password and no access.
  // Delete it, but only when it was never used, this account created it and it
  // belongs to nothing else (it was just removed from here, so no memberships).
  if (!target.lastSignInAt) {
    const [{ data: u }, { count }] = await Promise.all([
      db.auth.admin.getUserById(targetId),
      db.from('account_members').select('account_id', { count: 'exact', head: true }).eq('user_id', targetId),
    ])
    if (!count && u?.user?.app_metadata?.[INVITED_BY] === accountId) {
      const { error: delErr } = await db.auth.admin.deleteUser(targetId)
      if (delErr) console.error('[removeMember] could not delete unused invite login:', delErr)
    }
  }
}

// ── helpers ──────────────────────────────────────────────────────────────────

async function loadTarget(db: SupabaseClient, actorId: string, accountId: string, targetId: string) {
  const actorRole = await requireRole(db, actorId, accountId)
  if (!canManage(actorRole)) throw new AppError('Only owners and admins can change users', 403)
  if (targetId === actorId) throw new AppError('You cannot change your own access here')
  const { members } = await listAccountUsers(db, actorId, accountId)
  const t = members.find((m) => m.userId === targetId)
  if (!t) throw new AppError('The user is not on the account', 404)
  return { ...t, actorRole }
}

async function assertNotLastOwner(db: SupabaseClient, accountId: string) {
  const { count, error } = await db
    .from('account_members')
    .select('user_id', { count: 'exact', head: true })
    .eq('account_id', accountId)
    .eq('role', 'owner')
  if (error) dbError('assertNotLastOwner', error)
  if ((count ?? 0) <= 1) throw new AppError('The account must have at least one owner')
}
