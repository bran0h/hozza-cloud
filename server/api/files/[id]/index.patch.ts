import { z } from 'zod'
import { MAX_FILE_NAME_LENGTH, extensionOf } from '~~/shared/constants'
import type { Database } from '~~/types/database.types'

const Body = z.object({
  name: z.string().trim().min(1).max(MAX_FILE_NAME_LENGTH).optional(),
  folderId: z.string().uuid().optional(),
})

export default defineEventHandler(async (event) => {
  const user = await requireCloud(event)
  const fileId = getRouterParam(event, 'id')!
  const body = await parseBody(event, Body)

  if (body.name === undefined && body.folderId === undefined) {
    throw createError({ statusCode: 400, message: 'Nothing to update' })
  }

  const db = adminDb(event)
  const { data: file } = await db
    .from('files')
    .select('id, folder_id, owner_id')
    .eq('id', fileId)
    .is('deleted_at', null)
    .single()
  if (!file) throw createError({ statusCode: 404, message: 'File not found' })

  // Folder owners manage everything in the folder; an upload-share member
  // manages only what they put there themselves.
  const perm = await requireFolderRead(event, file.folder_id)
  const mayEdit = perm === 'owner' || (file.owner_id === user.id && perm === 'upload')
  if (!mayEdit) throw createError({ statusCode: 403, message: 'Not allowed' })

  if (body.folderId !== undefined && body.folderId !== file.folder_id) {
    const destPerm = await folderPermission(event, body.folderId)
    if (destPerm !== 'owner' && destPerm !== 'upload') {
      throw createError({ statusCode: 404, message: 'Destination folder not found' })
    }
  }

  const patch: Database['public']['Tables']['files']['Update'] = {}
  if (body.name !== undefined) {
    patch.name = body.name
    // Keep the extension column consistent with the name it was derived from,
    // otherwise icon resolution silently drifts after a rename.
    patch.extension = extensionOf(body.name)
  }
  if (body.folderId !== undefined) patch.folder_id = body.folderId

  const { data, error } = await db
    .from('files')
    .update(patch)
    .eq('id', fileId)
    .select('id, name, extension, folder_id')
    .single()

  if (error) throw mapDbError(error)
  return data
})
