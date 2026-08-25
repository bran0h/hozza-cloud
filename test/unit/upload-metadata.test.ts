import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { mediaMetadata } from '~~/server/utils/uploadMetadata'

const Body = z.object({ ...mediaMetadata })

/**
 * The complete step must never refuse a finished upload over decoration.
 *
 * A real regression: `Fangs.mp4` had no video track the browser could decode,
 * so the client sent `width: 0` and a strict `.positive()` answered
 * `400 width: too small`. The bytes were already in R2 by then, so the row sat
 * as `pending` forever — the file was stored, invisible, uncounted, and the
 * only symptom was a folder count that did not match Finder.
 */
describe('upload-complete metadata', () => {
  it('drops a zero dimension instead of rejecting the upload', () => {
    const parsed = Body.parse({ width: 0, height: 0, hasPreview: false })
    expect(parsed.width).toBeNull()
    expect(parsed.height).toBeNull()
  })

  it('drops a duration the browser could not measure', () => {
    // `video.duration` is Infinity for some variable-bitrate streams and NaN
    // before metadata loads; neither is a number Postgres wants.
    expect(Body.parse({ durationSeconds: Number.POSITIVE_INFINITY }).durationSeconds).toBeNull()
    expect(Body.parse({ durationSeconds: Number.NaN }).durationSeconds).toBeNull()
    expect(Body.parse({ durationSeconds: -1 }).durationSeconds).toBeNull()
  })

  it('keeps a real measurement', () => {
    const parsed = Body.parse({
      width: 4032,
      height: 3024,
      durationSeconds: 12.5,
      takenAt: '2026-08-01T10:00:00.000Z',
      hasPreview: true,
    })
    expect(parsed).toMatchObject({
      width: 4032,
      height: 3024,
      durationSeconds: 12.5,
      takenAt: '2026-08-01T10:00:00.000Z',
      hasPreview: true,
    })
  })

  it('clamps a duration past the ceiling rather than failing', () => {
    expect(Body.parse({ durationSeconds: 999_999 }).durationSeconds).toBe(86_400)
  })

  it('drops an unparseable capture date', () => {
    expect(Body.parse({ takenAt: 'not a date' }).takenAt).toBeNull()
    expect(Body.parse({}).takenAt).toBeNull()
  })

  it('is the schema both complete endpoints use', () => {
    // Two code paths reach the same row; a share-link upload failing where a
    // signed-in one succeeds is the kind of drift worth pinning down.
    for (const path of [
      'server/api/files/[id]/complete.post.ts',
      'server/api/share/[token]/files/[fileId]/complete.post.ts',
    ]) {
      const source = readFileSync(resolve(process.cwd(), path), 'utf8')
      expect(source, path).toContain('...mediaMetadata')
      expect(source, path).not.toContain('z.number().int().positive()')
    }
  })
})
