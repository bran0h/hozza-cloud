import type { H3Event } from 'h3'
import type { ResolvedShare } from './resolveShare'

/**
 * Folder listing for a public share.
 *
 * Mirrors /api/folders/:id but breadcrumbs stop at the shared folder — a
 * visitor must not learn the names of folders above what was shared with them.
 */
export async function listShareFolder(event: H3Event, share: ResolvedShare, folderId: string) {
  // A listing only means something for a folder share.
  requireFolderShare(share)

  const db = adminDb(event)

  const { data: folder } = await db
    .from('folders')
    .select('id, name, parent_id, ancestor_ids')
    .eq('id', folderId)
    .is('deleted_at', null)
    .maybeSingle()

  if (!folder) throw createError({ statusCode: 404, message: 'Not found' })

  const [{ data: folders }, { data: files }, { data: crumbRows }] = await Promise.all([
    db
      .from('folders')
      .select('id, name, created_at, updated_at, visitor_hash, owner_id, color')
      .eq('parent_id', folderId)
      .is('deleted_at', null)
      .order('name'),
    db
      .from('files')
      .select(
        'id, name, extension, mime_type, size_bytes, status, preview_status, width, height, duration_seconds, owner_id, created_at, updated_at, visitor_hash',
      )
      .eq('folder_id', folderId)
      .is('deleted_at', null)
      .eq('status', 'ready')
      .order('name'),
    folder.ancestor_ids.length
      ? db.from('folders').select('id, name').in('id', folder.ancestor_ids)
      : Promise.resolve({ data: [] as any[] }),
  ])

  // Trim the chain to the shared root and below.
  const rootIndex = folder.ancestor_ids.indexOf(share.folderId)
  const visibleAncestors = rootIndex === -1 ? [] : folder.ancestor_ids.slice(rootIndex)
  const byId = new Map((crumbRows ?? []).map((r: any) => [r.id, r]))
  const breadcrumbs = visibleAncestors
    .map((id: string) => byId.get(id))
    .filter(Boolean)
    .map((r: any) => ({ id: r.id, name: r.name }))

  // Sizes are computed with the service role here, so folder_child_sizes'
  // can_read_folder() gate would reject them; the subtree is already known to
  // be inside the share, so summing directly is both correct and cheaper.
  const { data: childSizes } = await db.rpc('share_child_sizes', { p_parent_id: folderId })
  const sizeByFolder = new Map<string, { size: number; files: number }>(
    (childSizes ?? []).map((r: any) => [
      r.folder_id as string,
      {
        size: Number(r.size_bytes),
        files: Number(r.file_count),
      },
    ]),
  )

  /*
   * `mine` tells the client which rows this visitor added, so it can offer a
   * delete on those and nothing else. The hash itself never leaves the server —
   * it is the credential the delete endpoints check.
   */
  const cookieId = visitorHash(event)
  const me = await currentUser(event)

  /*
   * Two ways a row can be yours:
   *  - you own it, which is now the normal case: writing through a link
   *    requires an account and the uploader owns what they upload.
   *  - the cookie matches, for rows created before that was true. Those are
   *    owned by the link's creator, so ownership alone would lock the person
   *    who actually added them out of removing them.
   */
  const isMine = (row: any) =>
    Boolean(
      (me && row.owner_id && row.owner_id === me.id) ||
      (cookieId && row.visitor_hash && row.visitor_hash === cookieId),
    )
  const strip = ({ visitor_hash: _drop, ...rest }: any) => rest

  return {
    permission: share.permission,
    folder: { id: folder.id, name: folder.name, parentId: folder.parent_id },
    breadcrumbs,
    isRoot: folderId === share.folderId,
    folders: (folders ?? []).map((f: any) => ({
      ...strip(f),
      size_bytes: sizeByFolder.get(f.id)?.size ?? 0,
      file_count: sizeByFolder.get(f.id)?.files ?? 0,
      mine: isMine(f),
    })),
    files: (files ?? []).map((f: any) => ({ ...strip(f), mine: isMine(f) })),
    share: { permission: share.permission, expiresAt: share.expiresAt },
  }
}
