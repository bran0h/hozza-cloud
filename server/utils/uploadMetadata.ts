import { z } from 'zod'

/**
 * The decorative half of the upload-complete body: dimensions, duration, and
 * the capture date.
 *
 * Deliberately forgiving, and shared by the signed-in and share-link paths.
 *
 * A strict `z.number().int().positive()` here cost real uploads. The browser
 * reports `videoWidth: 0` for an audio-only `.mov` and for a video whose track
 * it cannot decode, and `duration` comes back `Infinity` for some variable
 * bitrate streams. Either one failed the schema, so `complete` answered 400 —
 * and because the bytes were already in R2 by then, the row was left `pending`
 * forever: the file was uploaded, paid for, invisible, and missing from every
 * folder count. None of these fields is worth a lost file, so anything
 * unusable becomes null instead of an error.
 */
const positiveInt = (max: number) =>
  z.preprocess(
    (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.round(v) : null),
    z.number().int().positive().max(max).nullable(),
  )

export const mediaMetadata = {
  width: positiveInt(100_000),
  height: positiveInt(100_000),
  durationSeconds: z.preprocess(
    (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(v, 86_400) : null),
    z.number().nonnegative().max(86_400).nullable(),
  ),
  /**
   * When the photograph was taken, read from its EXIF by the client. A date the
   * client cannot express as a real instant is dropped rather than rejected.
   */
  takenAt: z.preprocess((v) => {
    if (typeof v !== 'string') return null
    const t = Date.parse(v)
    return Number.isNaN(t) ? null : new Date(t).toISOString()
  }, z.string().nullable()),
  hasPreview: z.boolean().default(false),
} as const
