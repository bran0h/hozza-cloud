import { z } from 'zod'

const Body = z.object({
  folderIds: z.array(z.string().uuid()).max(500).default([]),
  fileIds: z.array(z.string().uuid()).max(500).default([]),
  targetFolderId: z.string().uuid(),
})

/**
 * Batch move within the signed-in drive.
 *
 * The rules live in moveItems(); this supplies the drive's answer to "may this
 * caller move this?" — a folder owner manages everything in the folder, and
 * someone with an upload share manages only what they put there.
 */
export default defineEventHandler(async (event) => {
  const user = await requireCloud(event)
  const body = await parseBody(event, Body)

  if (!body.folderIds.length && !body.fileIds.length) {
    throw createError({ statusCode: 400, message: 'Nothing to move' })
  }

  // Write access to the destination, not merely the ability to see it.
  await requireFolderWrite(event, body.targetFolderId)

  const result = await moveItems(event, {
    ...body,
    // Only the owner may move a folder: upload rights let you add to a folder,
    // not rearrange somebody else's.
    mayMoveFolder: async (folder) => (await folderPermission(event, folder.id)) === 'owner',
    mayMoveFile: async (file) => {
      const perm = await folderPermission(event, file.folder_id)
      return perm === 'owner' || (perm === 'upload' && file.owner_id === user.id)
    },
  })

  await audit(event, 'items.move', 'folder', body.targetFolderId, {
    moved: result.moved,
    skipped: result.skipped.length,
  })

  return result
})
