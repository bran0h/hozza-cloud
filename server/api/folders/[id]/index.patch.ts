import { z } from 'zod'
import { FOLDER_COLOR_KEYS, type FolderColor, MAX_FILE_NAME_LENGTH } from '~~/shared/constants'
import type { Database } from '~~/types/database.types'

const Body = z.object({
  name: z.string().trim().min(1).max(MAX_FILE_NAME_LENGTH).optional(),
  parentId: z.string().uuid().nullable().optional(),
  /** Null clears the accent; omitting it leaves the colour alone. */
  color: z
    .enum(FOLDER_COLOR_KEYS as [FolderColor, ...FolderColor[]])
    .nullable()
    .optional(),
})

/** Rename and/or move. Both are owner-only; the DB enforces it again via RLS. */
export default defineEventHandler(async (event) => {
  await requireCloud(event)
  const folderId = getRouterParam(event, 'id')!
  const body = await parseBody(event, Body)

  if (body.name === undefined && body.parentId === undefined && body.color === undefined) {
    throw createError({ statusCode: 400, message: 'Nothing to update' })
  }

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

  if (body.parentId !== undefined) {
    if (folder.parent_id === null) {
      throw createError({ statusCode: 400, message: 'The root folder cannot be moved' })
    }
    if (body.parentId === null) {
      throw createError({ statusCode: 400, message: 'A folder must have a parent' })
    }
    /*
     * Self *and* descendants: `ancestor_ids` is maintained by a trigger that
     * walks the parent chain, and a folder inside its own subtree makes that
     * walk never terminate.
     */
    await assertMoveIsAcyclic(event, folderId, body.parentId)

    // You must be able to write the destination, not merely read it.
    const destPerm = await folderPermission(event, body.parentId)
    if (destPerm !== 'owner' && destPerm !== 'upload') {
      throw createError({ statusCode: 404, message: 'Destination folder not found' })
    }
  }

  const patch: Database['public']['Tables']['folders']['Update'] = {}
  if (body.name !== undefined) patch.name = body.name
  if (body.parentId !== undefined) patch.parent_id = body.parentId
  if (body.color !== undefined) patch.color = body.color

  const { data, error } = await db
    .from('folders')
    .update(patch)
    .eq('id', folderId)
    .select('id, name, parent_id, color')
    .single()

  if (error) throw mapDbError(error)
  return data
})
