import type { H3Event } from 'h3'
import type { CurrentUser } from './auth'

/**
 * Creates the profile row for a signed-in account that has none. Returns whether it
 * created one.
 *
 * `handle_new_user` normally does this on signup, but it only covers accounts
 * created *after* the trigger existed. Anyone who signed up earlier — or during
 * a window where the trigger was broken — would otherwise be permanently stuck
 * on "no root folder". Self-healing here means that never needs a deploy to fix.
 *
 * Also used by the access check: roles live on the profile, so an account without
 * one cannot hold any and would be turned away before anything could heal it.
 * Allowlisted emails become admins on creation.
 */
export async function ensureProfile(event: H3Event, user: CurrentUser): Promise<boolean> {
  const db = adminDb(event)

  // profiles.email is NOT NULL, but the JWT claim is optional — an account with
  // no email would fail the insert with a constraint violation several lines
  // below. Fail here instead, where the reason is obvious.
  if (!user.email) {
    throw createError({
      statusCode: 403,
      message: 'Your account has no email address, so a drive cannot be created for it.',
    })
  }

  const { data: profile } = await db.from('profiles').select('id').eq('id', user.id).maybeSingle()
  if (profile) return false

  const { data: listed } = await db
    .from('admin_emails')
    .select('email')
    .eq('email', user.email)
    .maybeSingle()

  const meta = (user.claims.user_metadata ?? {}) as Record<string, string>
  const { error } = await db.from('profiles').insert({
    id: user.id,
    email: user.email,
    full_name: meta.full_name ?? meta.name ?? null,
    avatar_url: meta.avatar_url ?? meta.picture ?? null,
    role: listed ? 'admin' : 'user',
  })
  // 23505 means another in-flight request won the race — that is fine.
  if (error && error.code !== '23505') {
    throw createError({
      statusCode: 500,
      message: `Could not create your profile: ${error.message}`,
    })
  }
  return !error
}

/**
 * Makes sure the signed-in user has a profile and a root folder, creating them
 * if not, and returns the root folder id.
 */
export async function ensureProvisioned(event: H3Event, user: CurrentUser): Promise<string> {
  const db = adminDb(event)
  await ensureProfile(event, user)

  // Only admins get a drive of their own; everyone else works entirely inside
  // folders shared with them, so there is nothing to provision.
  if (!(await isAdmin(event))) {
    const existing = await findRoot(db, user.id)
    if (existing) return existing
    throw createError({
      statusCode: 404,
      message: 'no_personal_drive',
      data: { reason: 'no_personal_drive' },
    })
  }

  const root = await findRoot(db, user.id)
  if (root) return root

  const { data: created, error } = await db
    .from('folders')
    .insert({ owner_id: user.id, name: 'My Drive', parent_id: null })
    .select('id')
    .single()

  if (error) {
    // folders_one_root fired: a concurrent request created it first.
    if (error.code === '23505') {
      const again = await findRoot(db, user.id)
      if (again) return again
    }
    throw createError({ statusCode: 500, message: `Could not create your drive: ${error.message}` })
  }
  return created.id
}

async function findRoot(db: any, ownerId: string): Promise<string | null> {
  const { data } = await db
    .from('folders')
    .select('id')
    .eq('owner_id', ownerId)
    .is('parent_id', null)
    .is('deleted_at', null)
    .maybeSingle()
  return data?.id ?? null
}
