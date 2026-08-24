import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { PREVIEW_MAX_EDGE } from '~~/shared/constants'
import { SERVER_PREVIEW_MAX_BYTES, canServerPreview } from '~~/server/utils/serverPreview'

/**
 * The client makes thumbnails for what the browser can decode. What was left
 * over is the output people actually have — an iPhone HEIC, a scanned TIFF —
 * which arrived with no preview at all and sat in the grid as a generic icon.
 */
describe('what the server will try', () => {
  const small = 1024

  it('takes the formats the browser cannot', () => {
    expect(canServerPreview('image/heic', small)).toBe(true)
    expect(canServerPreview('image/heif', small)).toBe(true)
    expect(canServerPreview('image/tiff', small)).toBe(true)
    expect(canServerPreview('image/bmp', small)).toBe(true)
  })

  it('refuses to rasterise an SVG', () => {
    /*
     * Rasterising means parsing untrusted markup with librsvg, which can fetch
     * and recurse. It is already displayed safely as an <img>, so there is
     * nothing to gain for the risk.
     */
    expect(canServerPreview('image/svg+xml', small)).toBe(false)
  })

  it('does not pretend to handle video', () => {
    // A frame grab needs ffmpeg, which the serverless bundle cannot carry.
    expect(canServerPreview('video/mp4', small)).toBe(false)
    expect(canServerPreview('video/quicktime', small)).toBe(false)
  })

  it('leaves very large images alone', () => {
    // The original is read into memory and resized inside an invocation that
    // has a time limit; a 200 MB TIFF keeps its icon instead.
    expect(canServerPreview('image/tiff', SERVER_PREVIEW_MAX_BYTES)).toBe(true)
    expect(canServerPreview('image/tiff', SERVER_PREVIEW_MAX_BYTES + 1)).toBe(false)
  })

  it('ignores case and missing types', () => {
    expect(canServerPreview('IMAGE/TIFF', small)).toBe(true)
    expect(canServerPreview('', small)).toBe(false)
  })
})

describe('the decode itself', () => {
  it('has a libvips that can read HEIF', () => {
    /*
     * Not a given: sharp's prebuilt binaries omit some codecs for licensing
     * reasons, and HEIC is the format this fallback exists for. If this ever
     * fails on a deployment target, the fallback silently stops covering
     * phone photos.
     */
    expect(sharp.format.heif?.input?.buffer, 'no HEIF decoder in this build').toBe(true)
  })

  it('produces a webp thumbnail bounded by the same edge the client uses', async () => {
    // A real round trip: 1200×800 in, a thumbnail out, so the resize options
    // are exercised rather than merely spelled correctly.
    const original = await sharp({
      create: { width: 1200, height: 800, channels: 3, background: '#3b82f6' },
    })
      .png()
      .toBuffer()

    const thumb = await sharp(original, { failOn: 'none' })
      .resize(PREVIEW_MAX_EDGE, PREVIEW_MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 78 })
      .toBuffer()

    const meta = await sharp(thumb).metadata()
    expect(meta.format).toBe('webp')
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBe(PREVIEW_MAX_EDGE)
    // Aspect ratio kept: 1200×800 is 3:2, so 480 wide means 320 tall.
    expect(meta.height).toBe(320)
    expect(thumb.byteLength).toBeLessThan(original.byteLength)
  })

  it('does not enlarge an image smaller than the thumbnail', async () => {
    const tiny = await sharp({
      create: { width: 60, height: 40, channels: 3, background: '#000' },
    })
      .png()
      .toBuffer()

    const out = await sharp(tiny)
      .resize(PREVIEW_MAX_EDGE, PREVIEW_MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
      .webp()
      .toBuffer()

    const meta = await sharp(out).metadata()
    expect(meta.width).toBe(60)
  })
})

describe('a failed attempt is not retried forever', () => {
  const src = readFileSync(resolve(__dirname, '../../server/utils/serverPreview.ts'), 'utf8')
  const sweep = readFileSync(resolve(__dirname, '../../server/utils/maintenance.ts'), 'utf8')

  it('stamps the row even when the decode fails', () => {
    // preview_updated_at is the "already tried" marker.
    const catchBlock = src.slice(src.lastIndexOf('} catch'))
    expect(catchBlock).toMatch(/stamp\('unsupported'\)/)
    expect(src).toMatch(/preview_updated_at: new Date\(\)\.toISOString\(\)/)
  })

  it('and the sweep only picks up rows never attempted', () => {
    const backfill = sweep.slice(sweep.indexOf('export async function backfillPreviews'))
    expect(backfill).toMatch(/\.is\('preview_updated_at', null\)/)
  })

  it('never fails an upload over a missing thumbnail', () => {
    // The upload already succeeded; a decoration must not undo that.
    expect(src).toMatch(/Returns what happened rather than throwing/)
    expect(src).not.toMatch(/throw createError/)
  })
})
