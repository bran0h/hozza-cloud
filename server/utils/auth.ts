import type { H3Event } from 'h3'
import {
  serverSupabaseClient,
  serverSupabaseServiceRole,
  serverSupabaseUser,
} from '#supabase/server'
import type { FolderPermission } from '~~/shared/types'

export interface CurrentUser {
  id: string
  email: string | null
  claims: Record<string, any>
}

/**
 * `serverSupabaseUser` in @nuxtjs/supabase 2.x returns decoded **JWT claims**,
 * not a user row — the id lives on `sub`, not `id`. Reading `.id` off it yields
 * undefined, which then reaches Postgres as the string "undefined" and fails as
 * an invalid uuid. Normalise once here so no call site has to remember.
 */
export async function currentUser(event: H3Event): Promise<CurrentUser | null> {
  const claims = (await serverSupabaseUser(event).catch(() => null)) as Record<string, any> | null
  const id = claims?.sub ?? claims?.id
  if (!claims || !id) return null
  return { id, email: claims.email ?? null, claims }
}

/** Throws 401 rather than returning null — every caller needs a user. */
export async function requireUser(event: H3Event): Promise<CurrentUser> {
  const user = await currentUser(event)
  if (!user) throw createError({ statusCode: 401, message: 'Not signed in' })
  return user
}

/**
 * hozza-cloud is for people holding the `cloud` role, which is managed at
 * auth.hozza.dev. `admin` opens it too: that rule lives in the database function
 * `has_role()`, so it is asked rather than re-implemented here. Cached per request.
 *
 * Until the roles migration has been applied the function does not exist (PostgREST
 * answers PGRST202). Then the old rule stands, any signed-in account may enter, so
 * deploying before migrating changes nothing.
 */
export async function hasCloudAccess(event: H3Event): Promise<boolean> {
  if (event.context._cloudAccess === undefined) {
    const user = await currentUser(event)
    if (!user) {
      event.context._cloudAccess = false
    } else {
      const db = await serverSupabaseClient(event)
      const { data, error } = await db.rpc('has_role', { role_name: 'cloud' })
      if (error && error.code !== 'PGRST202') {
        throw createError({ statusCode: 500, message: error.message })
      }
      let allowed = error ? true : data === true

      // No profile means no roles: heal it, as ensureProvisioned would later, and ask again.
      // Creating it adds the roles given to the email at auth.hozza.dev beforehand.
      if (!allowed) {
        const created = await ensureProfile(event, user).catch(() => false)
        if (created) {
          const again = await db.rpc('has_role', { role_name: 'cloud' })
          allowed = again.data === true
        }
      }
      event.context._cloudAccess = allowed
    }
  }
  return event.context._cloudAccess as boolean
}

/**
 * Signed in AND allowed into hozza-cloud. Every route of the app itself uses this.
 *
 * Not the routes behind a public link (`/api/share/[token]/*`): writing through a
 * link needs an account, but not membership, since the link is the invitation.
 */
export async function requireCloud(event: H3Event): Promise<CurrentUser> {
  const user = await requireUser(event)
  if (!(await hasCloudAccess(event))) {
    throw createError({
      statusCode: 403,
      message: 'no_cloud_access',
      data: { reason: 'no_cloud_access' },
    })
  }
  return user
}

/** True when the caller has the admin role. Cached per request. */
export async function isAdmin(event: H3Event): Promise<boolean> {
  if (event.context._isAdmin === undefined) {
    const user = await currentUser(event)
    if (!user) {
      event.context._isAdmin = false
    } else {
      const db = await serverSupabaseClient(event)
      const { data } = await db.from('profiles').select('role').eq('id', user.id).single()
      event.context._isAdmin = data?.role === 'admin'
    }
  }
  return event.context._isAdmin as boolean
}

export async function requireAdmin(event: H3Event) {
  const user = await requireUser(event)
  const db = await serverSupabaseClient(event)
  const { data } = await db.from('profiles').select('role').eq('id', user.id).single()
  if (data?.role !== 'admin') throw createError({ statusCode: 403, message: 'Admins only' })
  return user
}

/**
 * Resolves the caller's permission on a folder by calling the *same* SQL
 * function the RLS policies use. Reimplementing the rule in TypeScript would
 * mean two definitions of "who can see this" that can drift apart; this way
 * there is one.
 */
export async function folderPermission(
  event: H3Event,
  folderId: string,
): Promise<FolderPermission | null> {
  const db = await serverSupabaseClient(event)
  const { data, error } = await db.rpc('folder_permission', { p_folder_id: folderId })
  if (error) throw createError({ statusCode: 500, message: error.message })
  return (data as FolderPermission | null) ?? null
}

export async function requireFolderWrite(event: H3Event, folderId: string) {
  const perm = await folderPermission(event, folderId)
  if (perm !== 'owner' && perm !== 'upload') {
    // 404 rather than 403: a folder you cannot read should not be confirmed to exist.
    throw createError({ statusCode: 404, message: 'Folder not found' })
  }

  /*
   * Only admins have a drive of their own. A non-admin resolving to 'owner'
   * means they own the folder outright, which should now be impossible —
   * except for accounts created before this rule, which kept a personal root.
   *
   * Writing through a share resolves to 'upload', not 'owner', so this blocks
   * personal storage without touching shared-folder uploads.
   */
  if (perm === 'owner' && !(await isAdmin(event))) {
    throw createError({
      statusCode: 403,
      message: 'Your account can only add files to folders that have been shared with you.',
    })
  }

  return perm
}

export async function requireFolderRead(event: H3Event, folderId: string) {
  const perm = await folderPermission(event, folderId)
  if (!perm) throw createError({ statusCode: 404, message: 'Folder not found' })
  return perm
}

/** Bypasses RLS. Only for writes the client is deliberately not trusted with. */
export function adminDb(event: H3Event) {
  return serverSupabaseServiceRole(event)
}

/**
 * User-scoped client — RLS applies and `auth.uid()` is populated.
 *
 * Required for any RPC whose SQL reads `auth.uid()` / `auth.jwt()`. Called
 * through `adminDb` those resolve to NULL, so a function that gates on
 * `can_read_folder()` silently returns nothing rather than erroring.
 */
export function userDb(event: H3Event) {
  return serverSupabaseClient(event)
}
