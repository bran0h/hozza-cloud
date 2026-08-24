import { PRESIGN_TTL, effectiveMimeType, isInlineSafe } from '~~/shared/constants'

export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token')!
  const fileId = getRouterParam(event, 'fileId')!
  const variant = String(getQuery(event).variant ?? 'original')
  const download = String(getQuery(event).download ?? '') === '1'

  if (variant !== 'original' && variant !== 'thumb') {
    throw createError({ statusCode: 400, message: 'variant must be "original" or "thumb"' })
  }

  const share = await resolveShare(event, token)
  const file = await assertFileInShare(event, share, fileId)

  if (variant === 'thumb' && file.preview_status !== 'ready') {
    throw createError({ statusCode: 404, message: 'No preview for this file' })
  }
  if (variant === 'original' && file.status !== 'ready') {
    throw createError({ statusCode: 409, message: 'Upload has not completed' })
  }

  const isThumb = variant === 'thumb'
  // Same extension fallback as the signed-in route, for the same reason.
  const mime = isThumb ? 'image/webp' : effectiveMimeType(file.mime_type, file.extension)
  // Same stored-XSS guard as the signed-in path — arguably more important here,
  // since the visitor is anonymous and the link may be widely circulated.
  const disposition = download || !isInlineSafe(mime) ? 'attachment' : 'inline'
  const ttl = isThumb ? PRESIGN_TTL.preview : PRESIGN_TTL.original

  const url = await presignGet({
    key: isThumb ? keyFor.thumb(fileId) : keyFor.original(fileId),
    expiresIn: ttl,
    fileName: file.name,
    disposition,
    contentType: mime,
  })

  setResponseHeader(event, 'Cache-Control', `private, max-age=${Math.floor(ttl / 2)}`)
  return sendRedirect(event, url, 302)
})
