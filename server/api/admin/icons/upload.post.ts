import { sanitizeSvg } from '~~/server/utils/svgSanitize'

/** Generous for an icon, small enough that sanitising it is never slow. */
const MAX_BYTES = 256 * 1024

/**
 * Accepts an SVG, cleans it, and stores it in R2 under a fresh id.
 *
 * The file is read into memory and rewritten here rather than presigned like
 * user uploads: an icon is served from our own origin on every page that lists
 * a file, so the bytes have to pass through sanitizeSvg() before they are ever
 * stored. Presigning would put the raw file in the bucket first, and something
 * that has already been stored tends to get served.
 */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)

  const parts = await readMultipartFormData(event)
  const file = parts?.find((p) => p.name === 'file' && p.filename)
  if (!file) throw createError({ statusCode: 400, message: 'No file was sent' })

  if (file.data.length > MAX_BYTES) {
    throw createError({ statusCode: 413, message: 'That SVG is larger than 256 KB' })
  }

  // The declared content type is the uploader's word for it and decides
  // nothing; sanitizeSvg() rejects anything that is not really an SVG.
  const { svg, removed } = sanitizeSvg(file.data.toString('utf8'))

  const id = crypto.randomUUID()
  await putObject(keyFor.icon(id), svg, 'image/svg+xml')

  await audit(event, 'icon.upload', 'icon', id, {
    filename: file.filename ?? null,
    bytes: svg.length,
    removed,
  })

  // What the rule's icon_key should be set to.
  return { id, url: `/api/icons/asset/${id}`, removed }
})
