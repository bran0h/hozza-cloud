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
 * Upload through a share link.
 *
 * **Reading a link is anonymous; writing to one is not.** An upload used to be
 * attributed to whoever created the link, because an anonymous visitor has no
 * profile and `files.owner_id` is NOT NULL — so a file someone else put in your
 * folder came back reading "Owner: you", which is simply false.
 *
 * Requiring a session fixes the attribution at its root: the uploader owns what
 * they upload, wherever it lands, and it counts against their quota rather than
 * making a link an unmetered write endpoint into someone else's bucket.
 */
export default defineEventHandler(async (event): Promise<UploadTicket> => {
  const token = getRouterParam(event, 'token')!
  const share = await resolveShare(event, token)
  requireUploadShare(share)

  // 401 tells the page to offer signing in, rather than failing mid-drop.
  const user = await requireUser(event)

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
  /*
   * The uploader's quota, not the link owner's. The file is theirs — the folder
   * it sits in belongs to somebody else, which is a different thing — and a
   * `used_bytes` trigger keyed on `owner_id` would disagree with any other
   * choice made here.
   */
  const { data: profile } = await db
    .from('profiles')
    .select('quota_bytes, used_bytes')
    .eq('id', user.id)
    .single()

  if (profile && Number(profile.used_bytes) + body.sizeBytes > Number(profile.quota_bytes)) {
    throw createError({ statusCode: 507, message: 'You are out of space' })
  }

  const mimeType = resolveMimeType(body.name, body.mimeType)
  const name = await uniqueNameInFolder(db, body.folderId, body.name)

  const { data: file, error } = await db
    .from('files')
    .insert({
      folder_id: body.folderId,
      // Whoever uploaded it, not whoever made the link.
      owner_id: user.id,
      name,
      extension: extensionOf(name),
      mime_type: mimeType,
      size_bytes: body.sizeBytes,
      status: 'pending',
      preview_status: isThumbnailable(mimeType) ? 'pending' : 'none',
      /*
       * Still recorded, for rows created before uploads required a session:
       * those are owned by the link's creator, and the cookie is the only thing
       * that knows who actually added them.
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
