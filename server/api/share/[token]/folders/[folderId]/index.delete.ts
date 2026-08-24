/**
 * Removes a folder a visitor created through this link.
 *
 * Refused when anything inside belongs to someone else. A folder delete is
 * recursive, so "I created this folder" is not on its own permission to remove
 * what other people put in it — and the visitor cannot see who added what.
 */
export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token')!
  const folderId = getRouterParam(event, 'folderId')!

  const share = await resolveShare(event, token)
  requireUploadShare(share)
  await assertFolderInShare(event, share, folderId)

  if (folderId === share.folderId) {
    throw createError({ statusCode: 403, message: 'This is the shared folder itself' })
  }

  const db = adminDb(event)
  const { data: folder } = await db
    .from('folders')
    .select('id, name, visitor_hash, owner_id')
    .eq('id', folderId)
    .is('deleted_at', null)
    .single()

  if (!folder || !(await isOwnedByVisitor(event, folder))) {
    throw createError({ statusCode: 403, message: 'You can only remove folders you created' })
  }

  // The whole subtree, since deleting a folder takes its contents with it.
  const { data: descendants } = await db
    .from('folders')
    .select('id, visitor_hash, owner_id')
    .contains('ancestor_ids', [folderId])

  const folderIds = [folderId, ...(descendants ?? []).map((f: any) => f.id)]

  const { data: nestedFiles } = await db
    .from('files')
    .select('id, visitor_hash, owner_id')
    .in('folder_id', folderIds)
    .is('deleted_at', null)

  // Same test as the folder itself: yours by ownership, or by the cookie for
  // rows that predate uploads needing an account.
  const rows = [...(descendants ?? []), ...(nestedFiles ?? [])]
  const owned = await Promise.all(rows.map((row: any) => isOwnedByVisitor(event, row)))
  const strangers = rows.filter((_, i) => !owned[i])

  if (strangers.length) {
    throw createError({
      statusCode: 403,
      message: 'This folder has things in it that other people added',
    })
  }

  const now = new Date().toISOString()
  await Promise.all([
    db.from('folders').update({ deleted_at: now }).in('id', folderIds),
    db.from('files').update({ deleted_at: now }).in('folder_id', folderIds).is('deleted_at', null),
  ])

  await audit(event, 'share.folder.delete', 'folder', folderId, {
    name: folder.name,
    share: share.id,
    folders: folderIds.length,
  })

  return { ok: true }
})
