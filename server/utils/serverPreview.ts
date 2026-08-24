import type { H3Event } from 'h3'
import sharp from 'sharp'
import { PREVIEW_MAX_EDGE } from '~~/shared/constants'

/**
 * Image types the browser cannot thumbnail but the server can.
 *
 * The client generates previews for everything it can decode (§7.4), which
 * covers the web formats. What is left is the camera and scanner output people
 * actually have: an iPhone HEIC or a scanned TIFF arrived with no preview at
 * all and sat in the grid as a generic icon.
 *
 * Deliberately not here:
 *  - **SVG.** Rasterising one means parsing untrusted markup with librsvg,
 *    which can fetch and recurse. It is already shown safely as an <img>.
 *  - **video.** Extracting a frame needs ffmpeg, which is not something the
 *    serverless bundle can carry.
 */
const SERVER_PREVIEWABLE = new Set([
  'image/heic',
  'image/heif',
  'image/tiff',
  'image/bmp',
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
])

/**
 * Above this the original is read into memory here, resized, and written back —
 * on a serverless invocation with a time limit. A 200 MB TIFF is not worth the
 * risk of a half-finished function; it keeps its icon.
 */
export const SERVER_PREVIEW_MAX_BYTES = 40 * 1024 * 1024

export function canServerPreview(mime: string, sizeBytes: number): boolean {
  return SERVER_PREVIEWABLE.has((mime || '').toLowerCase()) && sizeBytes <= SERVER_PREVIEW_MAX_BYTES
}

/**
 * Makes a thumbnail from the stored original.
 *
 * Returns what happened rather than throwing: a missing preview is a cosmetic
 * problem, and an upload that already succeeded must not be reported as failed
 * because its thumbnail could not be made.
 *
 * Either way the row is stamped — `preview_status` moves off `pending`, and
 * `preview_updated_at` is set even on failure so the sweep does not try the
 * same undecodable file every night.
 */
export async function generateServerPreview(
  event: H3Event,
  file: { id: string; mime_type: string; size_bytes: number | string },
): Promise<{ ok: boolean; reason?: string }> {
  const size = Number(file.size_bytes)
  if (!canServerPreview(file.mime_type, size)) {
    return { ok: false, reason: 'unsupported type or too large' }
  }

  const db = adminDb(event)
  const stamp = async (status: 'ready' | 'unsupported') => {
    await db
      .from('files')
      .update({ preview_status: status, preview_updated_at: new Date().toISOString() })
      .eq('id', file.id)
  }

  try {
    const original = await getObjectBytes(keyFor.original(file.id))
    if (!original) {
      await stamp('unsupported')
      return { ok: false, reason: 'the original is not in storage' }
    }

    const webp = await sharp(original, { failOn: 'none' })
      // `inside` keeps the aspect ratio and never enlarges a small image.
      // The same edge the client uses, so a thumbnail's origin is not
      // visible in the grid.
      .resize(PREVIEW_MAX_EDGE, PREVIEW_MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 78 })
      .toBuffer()

    await putObject(keyFor.thumb(file.id), webp, 'image/webp')
    await stamp('ready')
    return { ok: true }
  } catch (err: any) {
    // Marked as attempted, so the nightly sweep moves on rather than retrying
    // a file libvips cannot read.
    await stamp('unsupported')
    return { ok: false, reason: err?.message ?? 'could not be decoded' }
  }
}
