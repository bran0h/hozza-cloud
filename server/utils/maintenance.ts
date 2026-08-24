import type { H3Event } from 'h3'

export interface MaintenanceResult {
  scanned: number
  removed: number
  objectsDeleted: number
  bytesReclaimed: number
  errors: string[]
  dryRun: boolean
  /** The batch filled up — run again to continue. */
  hasMore: boolean
}

/**
 * Deliberately small.
 *
 * Each file means two R2 round trips, and on a serverless host the whole run
 * shares one request timeout. A batch that cannot finish inside it is worse
 * than a small one: the work is repeated from the start every time and never
 * completes.
 */
const DEFAULT_BATCH = 100

/** R2 tolerates this comfortably and it turns ~50s of serial deletes into ~7. */
const DELETE_CONCURRENCY = 8

const empty = (dryRun: boolean): MaintenanceResult => ({
  scanned: 0,
  removed: 0,
  objectsDeleted: 0,
  bytesReclaimed: 0,
  errors: [],
  dryRun,
  hasMore: false,
})

/**
 * Deletes the R2 objects belonging to a set of file ids.
 *
 * Keys are derived from the ids passed in — never from listing the bucket.
 * A prefix scan is not "the files we mean to delete", it is every file every
 * user has ever uploaded, and deriving a delete set that way has already
 * destroyed real data once in this project.
 */
async function removeObjects(ids: string[]): Promise<{ deleted: number; errors: string[] }> {
  let deleted = 0
  const errors: string[] = []

  const keys = ids.flatMap((id) => [keyFor.original(id), keyFor.thumb(id)])

  for (let i = 0; i < keys.length; i += DELETE_CONCURRENCY) {
    await Promise.all(
      keys.slice(i, i + DELETE_CONCURRENCY).map(async (key) => {
        try {
          await deleteObject(key)
          deleted++
        } catch (err: any) {
          // A missing object is the desired end state, not a failure.
          if (err?.$metadata?.httpStatusCode !== 404 && err?.name !== 'NotFound') {
            errors.push(`${key}: ${err?.message ?? err}`)
          }
        }
      }),
    )
  }
  return { deleted, errors }
}

/**
 * Hard-deletes files whose retention window has passed.
 *
 * Soft delete alone means every deletion is permanent storage cost: the row is
 * hidden but the object stays in R2 and the owner's quota is never reclaimed.
 */
export async function purgeTrash(
  event: H3Event,
  opts: { dryRun?: boolean; limit?: number } = {},
): Promise<MaintenanceResult> {
  const result = empty(opts.dryRun ?? false)
  const db = adminDb(event)

  const limit = opts.limit ?? DEFAULT_BATCH
  const days = await getSetting(event, 'trash_retention_days')
  const cutoff = new Date(Date.now() - Number(days) * 86_400_000).toISOString()

  const { data: files, error } = await db
    .from('files')
    .select('id, size_bytes')
    .not('deleted_at', 'is', null)
    .lt('deleted_at', cutoff)
    .limit(limit)

  if (error) {
    result.errors.push(error.message)
    return result
  }

  result.scanned = files?.length ?? 0
  result.hasMore = result.scanned === limit
  if (!result.scanned) return result

  const ids = files!.map((f) => f.id)
  result.bytesReclaimed = files!.reduce((n, f) => n + Number(f.size_bytes), 0)

  if (result.dryRun) return result

  const { deleted, errors } = await removeObjects(ids)
  result.objectsDeleted = deleted
  result.errors.push(...errors)

  // Rows go last: if the object delete fails we would rather retry next run
  // than lose the only record that the object exists.
  const { error: delErr } = await db.from('files').delete().in('id', ids)
  if (delErr) result.errors.push(delErr.message)
  else result.removed = ids.length

  // Folders carry no objects, so they can go straight away.
  await db.from('folders').delete().not('deleted_at', 'is', null).lt('deleted_at', cutoff)

  return result
}

/**
 * Clears rows left behind by an upload that never completed.
 *
 * The presign step reserves a row before any bytes move, so an abandoned upload
 * leaves a `pending` row with nothing behind it. Each is checked against R2
 * rather than assumed dead — a slow client should not have its upload deleted
 * out from under it.
 */
export async function sweepPendingUploads(
  event: H3Event,
  opts: { dryRun?: boolean; olderThanHours?: number; limit?: number } = {},
): Promise<MaintenanceResult> {
  const result = empty(opts.dryRun ?? false)
  const db = adminDb(event)

  const limit = opts.limit ?? DEFAULT_BATCH
  const cutoff = new Date(Date.now() - (opts.olderThanHours ?? 24) * 3_600_000).toISOString()

  const { data: files, error } = await db
    .from('files')
    .select('id')
    .in('status', ['pending', 'failed'])
    .lt('created_at', cutoff)
    .limit(limit)

  if (error) {
    result.errors.push(error.message)
    return result
  }

  result.scanned = files?.length ?? 0
  result.hasMore = result.scanned === limit
  if (!result.scanned) return result

  const orphans: string[] = []
  for (const f of files!) {
    const head = await headObject(keyFor.original(f.id))
    if (!head) orphans.push(f.id)
  }

  if (result.dryRun) {
    result.removed = orphans.length
    return result
  }
  if (!orphans.length) return result

  // Only the thumbnail can exist for these — the original is absent by
  // definition, which is what made them orphans.
  const { deleted, errors } = await removeObjects(orphans)
  result.objectsDeleted = deleted
  result.errors.push(...errors)

  const { error: delErr } = await db.from('files').delete().in('id', orphans)
  if (delErr) result.errors.push(delErr.message)
  else result.removed = orphans.length

  return result
}

/**
 * Makes the thumbnails the browser could not.
 *
 * The upload handler already tries this the moment a file lands, so this is for
 * the ones it could not: files uploaded before the fallback existed, and any
 * whose attempt failed at the time.
 *
 * `preview_updated_at` is the marker for "already tried" — set on failure as
 * well as success — so a file libvips genuinely cannot read is attempted once
 * rather than every night forever.
 */
export async function backfillPreviews(
  event: H3Event,
  opts: { dryRun?: boolean; limit?: number } = {},
): Promise<MaintenanceResult> {
  const result = empty(opts.dryRun ?? false)
  const db = adminDb(event)
  const limit = opts.limit ?? 25

  const { data: files, error } = await db
    .from('files')
    .select('id, mime_type, size_bytes')
    .eq('status', 'ready')
    .eq('preview_status', 'unsupported')
    .is('preview_updated_at', null)
    .is('deleted_at', null)
    .limit(limit)

  if (error) {
    result.errors.push(error.message)
    return result
  }

  const candidates = (files ?? []).filter((f: any) =>
    canServerPreview(f.mime_type, Number(f.size_bytes)),
  )

  result.scanned = candidates.length
  result.hasMore = (files?.length ?? 0) === limit
  if (!candidates.length) return result

  if (result.dryRun) {
    result.removed = candidates.length
    return result
  }

  /*
   * A small batch, run one at a time: each decode holds a whole image in
   * memory, and this shares an invocation with the purge.
   */
  for (const file of candidates) {
    const outcome = await generateServerPreview(event, file as any)
    if (outcome.ok) result.removed++
    else if (outcome.reason) result.errors.push(`${file.id}: ${outcome.reason}`)
  }

  return result
}
