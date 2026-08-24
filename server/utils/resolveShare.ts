import type { H3Event } from 'h3'

export interface ResolvedShare {
  id: string
  folderId: string
  /**
   * Files uploaded through a public link are attributed to whoever created the
   * link. `files.owner_id` is NOT NULL and an anonymous visitor has no profile,
   * so the alternative is a nullable owner and a quota nobody pays.
   */
  createdBy: string
  permission: 'read' | 'upload'
  expiresAt: string | null
  hasPassword: boolean
}

/**
 * The one place anonymous access is granted. Every `/api/share/**` route goes
 * through here, so there is exactly one thing to audit.
 *
 * RLS cannot help with public links — it has no visibility of a token in the
 * URL — so these routes run with the service role and this function is the
 * entire gate. It deliberately returns 404 for a missing, revoked or malformed
 * token: distinguishing "no such link" from "revoked link" would let someone
 * enumerate which tokens once existed.
 */
export async function resolveShare(event: H3Event, token: string): Promise<ResolvedShare> {
  if (!token || token.length > 128)
    throw createError({ statusCode: 404, message: 'Link not found' })

  const { data: share } = await adminDb(event)
    .from('folder_shares')
    .select('id, folder_id, created_by, permission, expires_at, revoked_at, password_hash')
    .eq('token', token)
    .eq('audience', 'public')
    .maybeSingle()

  if (!share || share.revoked_at) throw createError({ statusCode: 404, message: 'Link not found' })

  if (share.expires_at && new Date(share.expires_at) < new Date()) {
    throw createError({ statusCode: 410, message: 'This link has expired' })
  }

  if (share.password_hash && !hasShareAccess(event, share.id)) {
    throw createError({
      statusCode: 401,
      message: 'password_required',
      data: { reason: 'password_required', shareId: share.id },
    })
  }

  // A share whose folder is in the trash is dead: the owner deleting it is a
  // clearer signal than any expiry date.
  const { data: folder } = await adminDb(event)
    .from('folders')
    .select('id')
    .eq('id', share.folder_id)
    .is('deleted_at', null)
    .maybeSingle()
  if (!folder) throw createError({ statusCode: 404, message: 'Link not found' })

  return {
    id: share.id,
    folderId: share.folder_id,
    createdBy: share.created_by,
    permission: share.permission as 'read' | 'upload',
    expiresAt: share.expires_at,
    hasPassword: Boolean(share.password_hash),
  }
}

/**
 * Confirms a folder is the shared folder itself or one of its descendants.
 *
 * Without this every public link is a full-drive read: the routes run as the
 * service role, so an attacker could pass any folder id alongside a valid
 * token and it would be served.
 */
export async function assertFolderInShare(
  event: H3Event,
  share: ResolvedShare,
  folderId: string,
): Promise<void> {
  /*
   * The folder is always read, even when it is the share's own root.
   *
   * Returning early for the root skipped the `deleted_at` check, so a link with
   * upload permission kept accepting files into a folder the owner had already
   * moved to the trash — the listing 404'd while the upload endpoint answered
   * 200. Deleting a folder has to stop writes to it, not just reads.
   */
  const { data: folder } = await adminDb(event)
    .from('folders')
    .select('ancestor_ids')
    .eq('id', folderId)
    .is('deleted_at', null)
    .maybeSingle()

  if (!folder) throw createError({ statusCode: 404, message: 'Not found' })
  if (folderId === share.folderId) return

  if (!folder.ancestor_ids.includes(share.folderId)) {
    throw createError({ statusCode: 404, message: 'Not found' })
  }
}

/** Same check for a file, via the folder it lives in. */
export async function assertFileInShare(event: H3Event, share: ResolvedShare, fileId: string) {
  const { data: file } = await adminDb(event)
    .from('files')
    .select(
      'id, folder_id, name, mime_type, extension, status, preview_status, owner_id, size_bytes',
    )
    .eq('id', fileId)
    .is('deleted_at', null)
    .maybeSingle()

  if (!file) throw createError({ statusCode: 404, message: 'Not found' })
  await assertFolderInShare(event, share, file.folder_id)
  return file
}

export function requireUploadShare(share: ResolvedShare) {
  if (share.permission !== 'upload') {
    throw createError({ statusCode: 403, message: 'This link is read-only' })
  }
}
