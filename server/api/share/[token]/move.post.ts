import { z } from 'zod'

const Body = z.object({
  folderIds: z.array(z.string().uuid()).max(500).default([]),
  fileIds: z.array(z.string().uuid()).max(500).default([]),
  targetFolderId: z.string().uuid(),
})

/**
 * Moving things around inside a share.
 *
 * Same rules as the drive (moveItems holds them), with two differences that
 * matter:
 *
 *  - **everything stays inside the share.** Source and destination are both
 *    checked against the shared subtree, or a link would become a way to move
 *    files anywhere in the owner's drive.
 *  - **you may only move what you added.** The folder's owner rearranges their
 *    own drive through the drive; someone holding an upload link is not being
 *    invited to reorganise it.
 */
export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token')!
  const share = await resolveShare(event, token)
  requireUploadShare(share)

  // Writing through a link needs an account, as uploading does.
  await requireUser(event)

  const body = await parseBody(event, Body)

  if (!body.folderIds.length && !body.fileIds.length) {
    throw createError({ statusCode: 400, message: 'Nothing to move' })
  }

  // The destination, first: a 404 here says nothing about what exists outside.
  await assertFolderInShare(event, share, body.targetFolderId)

  const result = await moveItems(event, {
    ...body,
    mayMoveFolder: async (folder) => {
      // Inside the share, and yours.
      try {
        await assertFolderInShare(event, share, folder.id)
      } catch {
        return false
      }
      // The shared folder itself is the boundary, not something to relocate.
      if (folder.id === share.folderId) return false
      return isOwnedByVisitor(event, folder)
    },
    mayMoveFile: async (file) => {
      try {
        await assertFolderInShare(event, share, file.folder_id)
      } catch {
        return false
      }
      return isOwnedByVisitor(event, file)
    },
  })

  await audit(event, 'share.items.move', 'folder', body.targetFolderId, {
    share: share.id,
    moved: result.moved,
    skipped: result.skipped.length,
  })

  return result
})
