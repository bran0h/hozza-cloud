import { PRESIGN_TTL } from '~~/shared/constants'

const MAX_PREVIEW_BYTES = 2 * 1024 * 1024

export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token')!
  const fileId = getRouterParam(event, 'fileId')!
  const sizeBytes = Number(getQuery(event).sizeBytes ?? 0)

  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_PREVIEW_BYTES) {
    throw createError({ statusCode: 400, message: 'Invalid preview size' })
  }

  const share = await resolveShare(event, token)
  requireUploadShare(share)
  // The other half of an upload, so it carries the same requirement: writing
  // through a link needs an account.
  await requireUser(event)
  await assertFileInShare(event, share, fileId)

  const uploadUrl = await presignPut({
    key: keyFor.thumb(fileId),
    contentType: 'image/webp',
    contentLength: sizeBytes,
    expiresIn: PRESIGN_TTL.upload,
  })
  return { uploadUrl, headers: { 'content-type': 'image/webp' }, expiresIn: PRESIGN_TTL.upload }
})
