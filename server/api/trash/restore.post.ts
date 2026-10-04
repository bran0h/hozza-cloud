import { z } from 'zod'

const Body = z.object({
  folderIds: z.array(z.string().uuid()).max(500).default([]),
  fileIds: z.array(z.string().uuid()).max(500).default([]),
})

/**
 * Puts soft-deleted items back.
 *
 * A file whose folder is still in the trash would come back invisible — it
 * would have no reachable parent — so restoring one restores the chain of
 * folders above it too.
 */
export default defineEventHandler(async (event) => {
  const user = await requireCloud(event)
  const body = await parseBody(event, Body)

  if (!body.folderIds.length && !body.fileIds.length) {
    throw createError({ statusCode: 400, message: 'Nothing to restore' })
  }

  const db = adminDb(event)
  const skipped: Array<{ id: string; reason: string }> = []

  /*
   * Every lookup below also requires `purge_requested_at is null`.
   *
   * A row already queued for permanent deletion is not restorable: the drain
   * removes its R2 objects before the row, so restoring one would put an empty
   * file back in the drive.
   */
  const foldersToRestore = new Set<string>()

  // Folders the caller asked for, plus everything beneath them.
  if (body.folderIds.length) {
    const { data: owned } = await db
      .from('folders')
      .select('id')
      .eq('owner_id', user.id)
      .in('id', body.folderIds)
      .not('deleted_at', 'is', null)
      .is('purge_requested_at', null)

    const ids = (owned ?? []).map((f) => f.id)
    for (const id of body.folderIds) {
      if (!ids.includes(id)) {
        skipped.push({ id, reason: 'not yours, not in the trash, or already being deleted' })
      }
    }
    ids.forEach((id) => foldersToRestore.add(id))

    if (ids.length) {
      const { data: descendants } = await db
        .from('folders')
        .select('id')
        .overlaps('ancestor_ids', ids)
        .not('deleted_at', 'is', null)
        .is('purge_requested_at', null)
      ;(descendants ?? []).forEach((d) => foldersToRestore.add(d.id))
    }
  }

  // Ancestors of any restored file, so it lands somewhere reachable.
  let fileIds: string[] = []
  if (body.fileIds.length) {
    const { data: files } = await db
      .from('files')
      .select('id, folder_id')
      .eq('owner_id', user.id)
      .in('id', body.fileIds)
      .not('deleted_at', 'is', null)
      .is('purge_requested_at', null)

    fileIds = (files ?? []).map((f) => f.id)
    for (const id of body.fileIds) {
      if (!fileIds.includes(id)) {
        skipped.push({ id, reason: 'not yours, not in the trash, or already being deleted' })
      }
    }

    const parents = [...new Set((files ?? []).map((f) => f.folder_id))]
    if (parents.length) {
      const { data: chain } = await db
        .from('folders')
        .select('id, ancestor_ids')
        .in('id', parents)
        .is('purge_requested_at', null)
      for (const f of chain ?? []) {
        foldersToRestore.add(f.id)
        ;(f.ancestor_ids ?? []).forEach((a: string) => foldersToRestore.add(a))
      }
    }
  }

  if (foldersToRestore.size) {
    await db
      .from('folders')
      .update({ deleted_at: null })
      .in('id', [...foldersToRestore])
  }
  if (fileIds.length) {
    await db.from('files').update({ deleted_at: null }).in('id', fileIds)
  }

  await audit(event, 'trash.restore', 'batch', undefined, {
    folders: foldersToRestore.size,
    files: fileIds.length,
  })

  return { restoredFolders: foldersToRestore.size, restoredFiles: fileIds.length, skipped }
})
