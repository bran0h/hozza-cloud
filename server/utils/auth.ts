import type { H3Event } from 'h3'
import { serverSupabaseClient, serverSupabaseServiceRole, serverSupabaseUser } from '#supabase/server'
import type { FolderPermission } from '~~/shared/types'

/** Throws 401 rather than returning null — every caller needs a user. */
export async function requireUser(event: H3Event) {
  const user = await serverSupabaseUser(event)
  if (!user) throw createError({ statusCode: 401, message: 'Not signed in' })
  return user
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
