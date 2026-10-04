import { PRESIGN_TTL } from '~~/shared/constants'

const MAX_PREVIEW_BYTES = 2 * 1024 * 1024

/**
 * Step 2b: a presigned PUT for the client-generated thumbnail.
 *
 * Locked to image/webp and a small ceiling — this slot exists for a ~480px
 * thumbnail, not as a second general-purpose upload channel that skips the
 * quota check.
 */
export default defineEventHandler(async (event) => {
  const user = await requireCloud(event)
  const fileId = getRouterParam(event, 'id')!
  const sizeBytes = Number(getQuery(event).sizeBytes ?? 0)

  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_PREVIEW_BYTES) {
    throw createError({ statusCode: 400, message: 'Invalid preview size' })
  }

  const db = adminDb(event)
  const { data: file } = await db
    .from('files')
    .select('id, folder_id, owner_id')
    .eq('id', fileId)
    .is('deleted_at', null)
    .single()

  if (!file) throw createError({ statusCode: 404, message: 'File not found' })
  if (file.owner_id !== user.id) throw createError({ statusCode: 403, message: 'Not your upload' })
  await requireFolderWrite(event, file.folder_id)

  const uploadUrl = await presignPut({
    key: keyFor.thumb(fileId),
    contentType: 'image/webp',
    contentLength: sizeBytes,
    expiresIn: PRESIGN_TTL.upload,
  })

  return { uploadUrl, headers: { 'content-type': 'image/webp' }, expiresIn: PRESIGN_TTL.upload }
})
