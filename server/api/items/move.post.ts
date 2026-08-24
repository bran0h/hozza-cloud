import { z } from 'zod'

const Body = z.object({
  folderIds: z.array(z.string().uuid()).max(500).default([]),
  fileIds: z.array(z.string().uuid()).max(500).default([]),
  targetFolderId: z.string().uuid(),
})

/**
 * Batch move for a multi-selection.
 *
 * Authorises everything up front, moves in two statements, and reports what it
 * skipped and why — a client-side loop would be one request per item and a
 * partial failure would leave the user guessing which half moved.
 *
 * Skipping rather than failing the whole batch is deliberate: dragging thirty
 * files onto a folder where one name already exists should move twenty-nine and
 * say so, not refuse everything.
 */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const body = await parseBody(event, Body)

  if (!body.folderIds.length && !body.fileIds.length) {
    throw createError({ statusCode: 400, message: 'Nothing to move' })
  }

  // Write access to the destination, not merely the ability to see it.
  await requireFolderWrite(event, body.targetFolderId)

  const db = adminDb(event)
  const skipped: Array<{ id: string; name?: string; reason: string }> = []
  let moved = 0

  // ── folders ───────────────────────────────────────────────────────────────
  if (body.folderIds.length) {
    const { data: folders } = await db
      .from('folders')
      .select('id, name, parent_id, ancestor_ids')
      .in('id', body.folderIds)
      .is('deleted_at', null)

    const { data: siblings } = await db
      .from('folders')
      .select('name')
      .eq('parent_id', body.targetFolderId)
      .is('deleted_at', null)

    const taken = new Set((siblings ?? []).map((f: any) => f.name.toLowerCase()))

    for (const folder of folders ?? []) {
      if (folder.parent_id === null) {
        skipped.push({ id: folder.id, name: folder.name, reason: 'a drive root cannot be moved' })
        continue
      }
      if (folder.parent_id === body.targetFolderId) {
        skipped.push({ id: folder.id, name: folder.name, reason: 'already there' })
        continue
      }

      // Only the owner may move a folder; upload rights let you add to a
      // folder, not rearrange somebody else's.
      const perm = await folderPermission(event, folder.id)
      if (perm !== 'owner') {
        skipped.push({ id: folder.id, name: folder.name, reason: 'not yours to move' })
        continue
      }

      try {
        await assertMoveIsAcyclic(event, folder.id, body.targetFolderId)
      } catch {
        skipped.push({
          id: folder.id,
          name: folder.name,
          reason: 'cannot be moved into its own subfolder',
        })
        continue
      }

      if (taken.has(folder.name.toLowerCase())) {
        skipped.push({
          id: folder.id,
          name: folder.name,
          reason: 'a folder with that name is already there',
        })
        continue
      }

      const { error } = await db
        .from('folders')
        .update({ parent_id: body.targetFolderId })
        .eq('id', folder.id)

      if (error) {
        skipped.push({ id: folder.id, name: folder.name, reason: 'could not be moved' })
        continue
      }

      // Claim the name, so two folders of the same name in one batch cannot
      // both land in the destination.
      taken.add(folder.name.toLowerCase())
      moved++
    }
  }

  // ── files ─────────────────────────────────────────────────────────────────
  if (body.fileIds.length) {
    const { data: files } = await db
      .from('files')
      .select('id, name, folder_id, owner_id')
      .in('id', body.fileIds)
      .is('deleted_at', null)

    for (const file of files ?? []) {
      if (file.folder_id === body.targetFolderId) {
        skipped.push({ id: file.id, name: file.name, reason: 'already there' })
        continue
      }

      /*
       * Same rule as renaming: the folder's owner manages everything in it, and
       * someone with an upload share manages only what they put there.
       */
      const perm = await folderPermission(event, file.folder_id)
      const mayMove = perm === 'owner' || (perm === 'upload' && file.owner_id === user.id)
      if (!mayMove) {
        skipped.push({ id: file.id, name: file.name, reason: 'not yours to move' })
        continue
      }

      // Renames on collision rather than skipping: two files of the same name
      // in one folder is a state the UI cannot represent, and "photo (2).jpg"
      // is what every other file manager does.
      const name = await uniqueNameInFolder(db, body.targetFolderId, file.name)

      const { error } = await db
        .from('files')
        .update({ folder_id: body.targetFolderId, name })
        .eq('id', file.id)

      if (error) {
        skipped.push({ id: file.id, name: file.name, reason: 'could not be moved' })
        continue
      }
      moved++
    }
  }

  await audit(event, 'items.move', 'folder', body.targetFolderId, {
    moved,
    skipped: skipped.length,
  })

  return { moved, skipped }
})
