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
  name: z.string().trim().min(1).max(MAX_FILE_NAME_LENGTH),
  sizeBytes: z.number().int().min(0),
  mimeType: z.string().trim().max(255).default('application/octet-stream'),
})

/**
 * Step 1 of the upload handshake: authorize, reserve a row, hand back a
 * presigned PUT. The bytes then go browser → R2 directly; nothing transits
 * this server.
 */
export default defineEventHandler(async (event): Promise<UploadTicket> => {
  const user = await requireCloud(event)
  const folderId = getRouterParam(event, 'id')!
  const body = await parseBody(event, Body)

  await requireFolderWrite(event, folderId)

  // R2 has no idea who our users are, so this is the only gate on the object
  // store. Everything below has to happen before a URL is minted.
  const maxUpload = await getSetting(event, 'max_upload_bytes')
  if (body.sizeBytes > maxUpload) {
    throw createError({
      statusCode: 413,
      message: `File is larger than the ${formatBytes(maxUpload)} limit`,
    })
  }

  const db = adminDb(event)

  /*
   * Usage with queued deletions already taken off.
   *
   * Emptying the trash queues rows and lets a background drain remove them, so
   * `used_bytes` still counts those bytes for a while. Charging for them here was
   * the worst version of the delay: somebody clears space, is told it is gone,
   * and is then refused the upload they cleared it for.
   */
  const { usedBytes, quotaBytes } = await usageFor(event, user.id)

  if (usedBytes + body.sizeBytes > quotaBytes) {
    throw createError({
      statusCode: 507,
      message: `Not enough space — ${formatBytes(Math.max(0, quotaBytes - usedBytes))} remaining`,
    })
  }

  const mimeType = resolveMimeType(body.name, body.mimeType)
  const name = await uniqueNameInFolder(db, folderId, body.name)

  const { data: file, error } = await db
    .from('files')
    .insert({
      folder_id: folderId,
      owner_id: user.id,
      name,
      extension: extensionOf(name),
      mime_type: mimeType,
      size_bytes: body.sizeBytes,
      status: 'pending',
      preview_status: isThumbnailable(mimeType) ? 'pending' : 'none',
    })
    .select('id')
    .single()

  if (error) throw createError({ statusCode: 500, message: error.message })

  /*
   * Over the threshold, hand back a part plan instead of one URL.
   *
   * A single PUT of a 4 GB file is a single point of failure: one dropped
   * connection at 90% means starting again, with no granularity to resume from.
   */
  const threshold = await getSetting(event, 'multipart_threshold_bytes')

  if (body.sizeBytes > threshold) {
    const key = keyFor.original(file.id)
    const uploadId = await createMultipartUpload(key, mimeType)
    const parts = await presignUploadParts({
      key,
      uploadId,
      partCount: partCountFor(body.sizeBytes),
      expiresIn: PRESIGN_TTL.upload,
    })

    await audit(event, 'file.upload.multipart', 'file', file.id, {
      name,
      parts: parts.length,
    })

    return {
      fileId: file.id,
      // No single URL exists for this upload; the parts are the upload.
      uploadUrl: '',
      headers: {},
      expiresIn: PRESIGN_TTL.upload,
      multipart: { uploadId, partSize: MULTIPART_PART_SIZE, parts },
    }
  }

  const uploadUrl = await presignPut({
    key: keyFor.original(file.id),
    contentType: mimeType,
    contentLength: body.sizeBytes,
    expiresIn: PRESIGN_TTL.upload,
  })

  return {
    fileId: file.id,
    uploadUrl,
    headers: { 'content-type': mimeType },
    expiresIn: PRESIGN_TTL.upload,
  }
})
