import { z } from 'zod'

const Body = z.object({
  folderIds: z.array(z.string().uuid()).max(500).default([]),
  fileIds: z.array(z.string().uuid()).max(500).default([]),
})

/**
 * Batch soft-delete for a multi-selection.
 *
 * A client-side loop would issue one request per item, so a 200-file selection
 * becomes 200 round trips and a partial failure leaves the user with no idea
 * what actually happened. This authorises everything up front, deletes in two
 * statements, and reports exactly what it skipped.
 */
export default defineEventHandler(async (event) => {
  const user = await requireCloud(event)
  const body = await parseBody(event, Body)

  if (!body.folderIds.length && !body.fileIds.length) {
    throw createError({ statusCode: 400, message: 'Nothing to delete' })
  }

  const db = adminDb(event)
  const now = new Date().toISOString()
  const skipped: Array<{ id: string; reason: string }> = []

  // ── folders ───────────────────────────────────────────────────────────────
  const folderIdsToDelete: string[] = []
  if (body.folderIds.length) {
    const { data: folders } = await db
      .from('folders')
      .select('id, parent_id')
      .in('id', body.folderIds)
      .is('deleted_at', null)

    for (const f of folders ?? []) {
      if (f.parent_id === null) {
        skipped.push({ id: f.id, reason: 'the root folder cannot be deleted' })
        continue
      }
      if ((await folderPermission(event, f.id)) !== 'owner') {
        skipped.push({ id: f.id, reason: 'not allowed' })
        continue
      }
      folderIdsToDelete.push(f.id)
    }
  }

  // Deleting a folder takes its whole subtree with it.
  let subtreeIds = [...folderIdsToDelete]
  if (folderIdsToDelete.length) {
    const { data: descendants } = await db
      .from('folders')
      .select('id, ancestor_ids')
      .is('deleted_at', null)
      .overlaps('ancestor_ids', folderIdsToDelete)
    subtreeIds = [...new Set([...subtreeIds, ...(descendants ?? []).map((d: any) => d.id)])]
  }

  // ── files ─────────────────────────────────────────────────────────────────
  const fileIdsToDelete: string[] = []
  if (body.fileIds.length) {
    const { data: files } = await db
      .from('files')
      .select('id, folder_id, owner_id')
      .in('id', body.fileIds)
      .is('deleted_at', null)

    // One permission lookup per distinct folder, not per file.
    const permCache = new Map<string, string | null>()
    for (const f of files ?? []) {
      if (!permCache.has(f.folder_id)) {
        permCache.set(f.folder_id, await folderPermission(event, f.folder_id))
      }
      const perm = permCache.get(f.folder_id)
      const mayDelete = perm === 'owner' || (f.owner_id === user.id && perm === 'upload')
      if (!mayDelete) skipped.push({ id: f.id, reason: 'not allowed' })
      else fileIdsToDelete.push(f.id)
    }
  }

  if (subtreeIds.length) {
    await db
      .from('files')
      .update({ deleted_at: now })
      .in('folder_id', subtreeIds)
      .is('deleted_at', null)
    await db.from('folders').update({ deleted_at: now }).in('id', subtreeIds)
  }
  if (fileIdsToDelete.length) {
    await db.from('files').update({ deleted_at: now }).in('id', fileIdsToDelete)
  }

  await audit(event, 'items.delete', 'batch', undefined, {
    folders: folderIdsToDelete.length,
    files: fileIdsToDelete.length,
    skipped: skipped.length,
  })

  return {
    deletedFolders: folderIdsToDelete.length,
    deletedDescendants: subtreeIds.length - folderIdsToDelete.length,
    deletedFiles: fileIdsToDelete.length,
    skipped,
  }
})
