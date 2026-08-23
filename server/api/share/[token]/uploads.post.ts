import { z } from 'zod'
import {
  MAX_FILE_NAME_LENGTH,
  PRESIGN_TTL,
  extensionOf,
  isThumbnailable,
  resolveMimeType,
} from '~~/shared/constants'
import { formatBytes } from '~~/shared/format'
import type { UploadTicket } from '~~/shared/types'

const Body = z.object({
  folderId: z.string().uuid(),
  name: z.string().trim().min(1).max(MAX_FILE_NAME_LENGTH),
  sizeBytes: z.number().int().min(0),
  mimeType: z.string().trim().max(255).default('application/octet-stream'),
})

/**
 * Upload through a public link. Mirrors the signed-in handshake, but the quota
 * consumed is the link creator's — otherwise an anonymous link would be an
 * unmetered write endpoint into someone else's bucket.
 */
export default defineEventHandler(async (event): Promise<UploadTicket> => {
  const token = getRouterParam(event, 'token')!
  const share = await resolveShare(event, token)
  requireUploadShare(share)

  const body = await parseBody(event, Body)
  await assertFolderInShare(event, share, body.folderId)

  const maxUpload = await getSetting(event, 'max_upload_bytes')
  if (body.sizeBytes > maxUpload) {
    throw createError({
      statusCode: 413,
      message: `File is larger than the ${formatBytes(maxUpload)} limit`,
    })
  }

  const db = adminDb(event)
  const { data: profile } = await db
    .from('profiles')
    .select('quota_bytes, used_bytes')
    .eq('id', share.createdBy)
    .single()

  if (profile && Number(profile.used_bytes) + body.sizeBytes > Number(profile.quota_bytes)) {
    throw createError({ statusCode: 507, message: 'This drive is full' })
  }

  const mimeType = resolveMimeType(body.name, body.mimeType)
  const name = await uniqueNameInFolder(db, body.folderId, body.name)

  const { data: file, error } = await db
    .from('files')
    .insert({
      folder_id: body.folderId,
      owner_id: share.createdBy,
      name,
      extension: extensionOf(name),
      mime_type: mimeType,
      size_bytes: body.sizeBytes,
      status: 'pending',
      preview_status: isThumbnailable(mimeType) ? 'pending' : 'none',
      /*
       * `owner_id` is the link's creator, so it cannot answer "did this visitor
       * add it?". Recording who did lets them remove their own mistake without
       * handing them everyone else's files.
       */
      visitor_hash: visitorHash(event, true),
      share_id: share.id,
    })
    .select('id')
    .single()

  if (error) throw mapDbError(error)

  const uploadUrl = await presignPut({
    key: keyFor.original(file.id),
    contentType: mimeType,
    contentLength: body.sizeBytes,
    expiresIn: PRESIGN_TTL.upload,
  })

  await audit(event, 'share.upload', 'share', share.id, { fileId: file.id, name })
  return {
    fileId: file.id,
    uploadUrl,
    headers: { 'content-type': mimeType },
    expiresIn: PRESIGN_TTL.upload,
  }
})
