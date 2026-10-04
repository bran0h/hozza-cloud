import { PRESIGN_TTL, effectiveMimeType, isInlineSafe } from '~~/shared/constants'

/**
 * Authorize, then 302 to a presigned GET.
 *
 * The redirect (rather than returning JSON) is deliberate: it lets
 * `<img src="/api/files/x/url?variant=thumb">` work with no JavaScript, and the
 * browser caches R2's response normally.
 */
export default defineEventHandler(async (event) => {
  await requireCloud(event)
  const fileId = getRouterParam(event, 'id')!
  const variant = String(getQuery(event).variant ?? 'original')
  const download = String(getQuery(event).download ?? '') === '1'

  if (variant !== 'original' && variant !== 'thumb') {
    throw createError({ statusCode: 400, message: 'variant must be "original" or "thumb"' })
  }

  const db = adminDb(event)
  const { data: file } = await db
    .from('files')
    .select('id, folder_id, name, mime_type, extension, status, preview_status')
    .eq('id', fileId)
    .is('deleted_at', null)
    .single()

  if (!file) throw createError({ statusCode: 404, message: 'File not found' })
  await requireFolderRead(event, file.folder_id)

  if (variant === 'thumb' && file.preview_status !== 'ready') {
    throw createError({ statusCode: 404, message: 'No preview for this file' })
  }
  if (variant === 'original' && file.status !== 'ready') {
    throw createError({ statusCode: 409, message: 'Upload has not completed' })
  }

  const isThumb = variant === 'thumb'
  /*
   * The extension decides for anything stored as an octet-stream. A .mov saved
   * with no content type was served as an attachment, so the viewer downloaded
   * it instead of playing it — and re-uploading is not a fix anyone should have
   * to perform.
   */
  const mime = isThumb ? 'image/webp' : effectiveMimeType(file.mime_type, file.extension)

  // Anything not on the inline allowlist is forced to download. Serving a
  // user-uploaded SVG or HTML file inline from our own origin would be stored
  // XSS — the file would run script with our cookies in scope.
  const disposition = download || !isInlineSafe(mime) ? 'attachment' : 'inline'
  const ttl = isThumb ? PRESIGN_TTL.preview : PRESIGN_TTL.original

  const url = await presignGet({
    key: isThumb ? keyFor.thumb(fileId) : keyFor.original(fileId),
    expiresIn: ttl,
    fileName: file.name,
    disposition,
    contentType: mime,
  })

  // Private: this URL is scoped to one user's authorization, never a shared cache.
  setResponseHeader(event, 'Cache-Control', `private, max-age=${Math.floor(ttl / 2)}`)
  return sendRedirect(event, url, 302)
})
