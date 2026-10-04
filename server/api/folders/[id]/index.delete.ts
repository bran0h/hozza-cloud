/**
 * Soft delete. The nightly purge task reclaims R2 objects after the retention
 * window, which is also what makes an undo possible.
 *
 * Children are not stamped individually: `folders_select` hides anything whose
 * ancestor chain is deleted only if we cascade, so we stamp the subtree via the
 * ancestor index — cheap because of the GIN index on ancestor_ids.
 */
export default defineEventHandler(async (event) => {
  await requireCloud(event)
  const folderId = getRouterParam(event, 'id')!

  const perm = await folderPermission(event, folderId)
  if (perm !== 'owner') throw createError({ statusCode: 404, message: 'Folder not found' })

  const db = adminDb(event)
  const { data: folder } = await db
    .from('folders')
    .select('id, parent_id')
    .eq('id', folderId)
    .is('deleted_at', null)
    .single()
  if (!folder) throw createError({ statusCode: 404, message: 'Folder not found' })
  if (folder.parent_id === null) {
    throw createError({ statusCode: 400, message: 'The root folder cannot be deleted' })
  }

  const now = new Date().toISOString()

  /*
   * Paged: an unbounded select stops at PostgREST's row cap and reports success,
   * so a subtree wider than that would leave descendants unstamped — visible in
   * a listing whose parent is in the trash, and never collected by the purge.
   */
  const subtree = await pageThrough<{ id: string }>((from, to) =>
    db
      .from('folders')
      .select('id')
      .contains('ancestor_ids', [folderId])
      .is('deleted_at', null)
      .order('id')
      .range(from, to),
  )
  const ids = [folderId, ...subtree.map((r) => r.id)]

  await db.from('files').update({ deleted_at: now }).in('folder_id', ids).is('deleted_at', null)
  const { error } = await db.from('folders').update({ deleted_at: now }).in('id', ids)
  if (error) throw createError({ statusCode: 500, message: error.message })

  await audit(event, 'folder.delete', 'folder', folderId, { descendants: ids.length - 1 })
  return { ok: true, deletedFolders: ids.length }
})
