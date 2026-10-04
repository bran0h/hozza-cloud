import { z } from 'zod'

const Query = z.object({
  /** Keyset cursor: the `timeline_at` of the last row already seen. */
  before: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(80),
})

/**
 * Every picture and video you own, newest first, for the timeline.
 *
 * Ordered by when it was taken, falling back to when it was uploaded — an
 * imported library has no upload dates worth grouping by, and a photo with no
 * EXIF still has to appear somewhere sensible rather than vanish.
 *
 * Keyset pagination on that same expression rather than an offset: a timeline is
 * scrolled, and an offset walk shows a row twice the moment anything is added.
 */
export default defineEventHandler(async (event) => {
  const user = await requireCloud(event)
  const { before, limit } = parseQuery(event, Query)

  /*
   * Own files only, like the dashboard's recents. A folder shared with you is
   * browsable as a folder; folding somebody else's holiday into your timeline is
   * a different product decision, and not one to make silently.
   */
  let query = adminDb(event)
    .from('files')
    .select(
      'id, name, extension, mime_type, size_bytes, width, height, duration_seconds, preview_status, folder_id, taken_at, created_at, timeline_at',
    )
    .eq('owner_id', user.id)
    .eq('status', 'ready')
    .is('deleted_at', null)
    // Pictures and clips: a timeline of spreadsheets is a file list.
    .or('mime_type.like.image/%,mime_type.like.video/%')
    /*
     * One column, generated as `coalesce(taken_at, created_at)`.
     *
     * Ordering by taken_at and then created_at looked equivalent and is not: it
     * puts every dated row above every undated one, whatever their dates, so a
     * 2019 holiday sat above yesterday's screenshot.
     */
    .order('timeline_at', { ascending: false })
    .limit(limit)

  // The cursor compares against the same column the order uses, which is the
  // point of having it be a column.
  if (before) query = query.lt('timeline_at', before)

  const { data, error } = await query
  if (error) throw createError({ statusCode: 500, message: error.message })

  const photos = (data ?? []).map((f: any) => ({
    ...f,
    size_bytes: Number(f.size_bytes),
    /** What the timeline groups and sorts by; the database resolved it. */
    at: f.timeline_at,
    /** Whether the date is the real one or a stand-in, so the UI can say so. */
    dated: Boolean(f.taken_at),
  }))

  const last = photos[photos.length - 1]

  return {
    photos,
    // Only when the page came back full; otherwise this is the end of the roll.
    nextBefore: photos.length === limit && last ? last.at : null,
  }
})
