import { z } from 'zod'
import { MAX_FILE_NAME_LENGTH } from '~~/shared/constants'

const Body = z.object({
  parentId: z.string().uuid(),
  name: z.string().trim().min(1).max(MAX_FILE_NAME_LENGTH),
})

/**
 * Creates a subfolder through an upload link.
 *
 * Somewhere to put things is part of being able to add things — a link that
 * accepts fifty photos but forces them all into one folder is not much of an
 * upload link. Read-only links are unaffected: requireUploadShare() gates this
 * exactly as it gates uploads.
 */
export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token')!
  const share = await resolveShare(event, token)
  requireUploadShare(share)

  const body = await parseBody(event, Body)
  await assertFolderInShare(event, share, body.parentId)

  const { data: folder, error } = await adminDb(event)
    .from('folders')
    .insert({
      parent_id: body.parentId,
      name: body.name,
      // Same attribution as an upload: owned by the link's creator, tagged with
      // who actually made it. `ancestor_ids` is maintained by a trigger.
      owner_id: share.createdBy,
      visitor_hash: visitorHash(event, true),
      share_id: share.id,
    })
    .select('id, name')
    .single()

  if (error) throw mapDbError(error)

  await audit(event, 'share.folder.create', 'folder', folder.id, {
    name: folder.name,
    share: share.id,
  })
  return { id: folder.id, name: folder.name }
})
