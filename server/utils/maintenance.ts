import sharp from 'sharp'
import { readExifDate } from '~~/shared/exifDate'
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
  /** Uploads that had landed after all and were finished off. */
  recovered: number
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
  recovered: 0,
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
 * Drains the queue of items someone asked to delete for good.
 *
 * The counterpart to `purgeTrash`, which works on a retention deadline. This one
 * works on an explicit request: `POST /api/trash/purge` stamps
 * `purge_requested_at` and returns, and the rows are actually removed here — a
 * batch at a time, by whoever calls next.
 *
 * That indirection is the whole point. Deleting several hundred R2 objects does
 * not fit in one serverless invocation, and driving the batches from the browser
 * meant the work stopped the moment the tab was closed or the machine went to
 * sleep. Written to the database, the request outlives both: the nightly task
 * finishes anything a browser did not, and nothing is left half-deleted with no
 * record of what remained.
 *
 * `ownerId` narrows it to one person, so a request can drain its own caller's
 * queue without touching anybody else's.
 */
export async function purgeRequested(
  event: H3Event,
  opts: { dryRun?: boolean; limit?: number; ownerId?: string } = {},
): Promise<MaintenanceResult> {
  const result = empty(opts.dryRun ?? false)
  const db = adminDb(event)
  const limit = opts.limit ?? DEFAULT_BATCH

  let fileQuery = db
    .from('files')
    .select('id, size_bytes')
    .not('purge_requested_at', 'is', null)
    // Oldest request first, so a queue under load still drains in order rather
    // than starving whoever asked first.
    .order('purge_requested_at')
    .limit(limit)
  if (opts.ownerId) fileQuery = fileQuery.eq('owner_id', opts.ownerId)

  const { data: files, error } = await fileQuery
  if (error) {
    result.errors.push(error.message)
    return result
  }

  const ids = (files ?? []).map((f) => f.id)
  result.scanned = ids.length
  result.bytesReclaimed = (files ?? []).reduce((n, f) => n + Number(f.size_bytes), 0)

  if (!result.dryRun && ids.length) {
    const { deleted, errors } = await removeObjects(ids)
    result.objectsDeleted = deleted
    result.errors.push(...errors)

    // Rows last: a failed object delete should cost a retry next run, not the
    // only record that the object is there at all.
    const { error: delErr } = await db.from('files').delete().in('id', ids)
    if (delErr) result.errors.push(delErr.message)
    else result.removed = ids.length
  }

  /*
   * Folders only with whatever budget the files left over, and only once no
   * queued files remain anywhere beneath them.
   *
   * Deleting a folder row cascades to the file rows inside it, and a file row
   * that goes that way takes the only reference to its R2 object with it — the
   * bytes would be billed forever with nothing left pointing at them.
   */
  const budget = limit - ids.length
  if (budget > 0) {
    let folderQuery = db
      .from('folders')
      .select('id')
      .not('purge_requested_at', 'is', null)
      .order('purge_requested_at')
      .limit(budget)
    if (opts.ownerId) folderQuery = folderQuery.eq('owner_id', opts.ownerId)

    const { data: folders, error: folderErr } = await folderQuery
    if (folderErr) result.errors.push(folderErr.message)

    const folderIds = (folders ?? []).map((f) => f.id)
    result.scanned += folderIds.length

    if (!result.dryRun && folderIds.length) {
      const keep = await foldersStillHoldingFiles(db, folderIds)
      const ready = folderIds.filter((id) => !keep.has(id))

      if (ready.length) {
        const { error: delErr } = await db.from('folders').delete().in('id', ready)
        if (delErr) result.errors.push(delErr.message)
        else result.removed += ready.length
      }
    }
  }

  result.hasMore = await queuedRemains(db, opts.ownerId)
  return result
}

/**
 * Which of these folders still have queued files somewhere inside them.
 *
 * A folder is safe to delete only once nothing is left below it, or the cascade
 * takes file rows whose objects are still in R2.
 */
async function foldersStillHoldingFiles(
  db: ReturnType<typeof adminDb>,
  folderIds: string[],
): Promise<Set<string>> {
  const blocked = new Set<string>()

  // Direct children first: the cheap case, and the common one.
  const { data: direct } = await db
    .from('files')
    .select('folder_id')
    .in('folder_id', folderIds)
    .limit(1000)
  for (const row of direct ?? []) blocked.add(row.folder_id)

  /*
   * Then anything deeper. A folder whose own children are gone can still have a
   * grandchild holding files, and `ancestor_ids` is what answers that without a
   * recursive walk.
   */
  const { data: descendants } = await db
    .from('folders')
    .select('id, ancestor_ids')
    .overlaps('ancestor_ids', folderIds)
    .limit(1000)

  const descendantIds = (descendants ?? []).map((d: any) => d.id)
  if (descendantIds.length) {
    const { data: deep } = await db
      .from('files')
      .select('folder_id')
      .in('folder_id', descendantIds)
      .limit(1000)

    const holding = new Set((deep ?? []).map((r: any) => r.folder_id))
    for (const d of descendants ?? []) {
      if (!holding.has(d.id)) continue
      for (const a of (d as any).ancestor_ids ?? []) {
        if (folderIds.includes(a)) blocked.add(a)
      }
    }
  }

  return blocked
}

/** Whether anything is still queued, so a caller knows to come back. */
async function queuedRemains(db: ReturnType<typeof adminDb>, ownerId?: string): Promise<boolean> {
  for (const table of ['files', 'folders'] as const) {
    let q = db
      .from(table)
      .select('id', { count: 'exact', head: true })
      .not('purge_requested_at', 'is', null)
    if (ownerId) q = q.eq('owner_id', ownerId)
    const { count } = await q
    if ((count ?? 0) > 0) return true
  }
  return false
}

/**
 * Resolves rows left behind by an upload that never completed.
 *
 * The presign step reserves a row before any bytes move, so an abandoned upload
 * leaves a `pending` row with nothing behind it. Each is checked against R2
 * rather than assumed dead — a slow client should not have its upload deleted
 * out from under it.
 *
 * Two outcomes, because a stuck row does not always mean nothing arrived. The
 * bytes were in the bucket and only the final `complete` call had failed — a
 * strict metadata schema rejecting `width: 0` was enough to do it — which left
 * the file stored, billed, and invisible in every listing forever: this sweep
 * deleted nothing (the object exists) and nothing else ever looked at it. An
 * object of exactly the reserved size *is* a finished upload, which is the same
 * test `complete` applies, so those are promoted rather than abandoned.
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
    .select('id, size_bytes, deleted_at')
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
  const landed: Array<{ id: string; etag: string | null }> = []

  for (const f of files!) {
    const head = await headObject(keyFor.original(f.id))
    if (!head) {
      orphans.push(f.id)
      continue
    }
    // A wrong size is neither finished nor obviously abandoned, so it is left
    // alone rather than deleted on a guess.
    if (head.size !== Number(f.size_bytes)) continue
    // And a row already in the trash is not one to finish off: the upload may
    // well have landed, but the person has since thrown it away, and promoting
    // it would put a file they deleted back into their drive.
    if (f.deleted_at) continue
    landed.push({ id: f.id, etag: head.etag ?? null })
  }

  if (result.dryRun) {
    result.removed = orphans.length
    result.recovered = landed.length
    return result
  }

  /*
   * Status only. The thumbnail and the capture date are left for the backfill
   * passes that already exist — this one has no business decoding images, and a
   * file in the listing without a preview beats a file that is not there.
   */
  for (const f of landed) {
    const { error: fixErr } = await db
      .from('files')
      .update({ status: 'ready', checksum: f.etag })
      .eq('id', f.id)
    if (fixErr) result.errors.push(fixErr.message)
    else result.recovered++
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

/**
 * Fills in `taken_at` for photographs uploaded before the timeline existed.
 *
 * Two reasons this has to happen server-side as well as in the browser:
 * everything already in the drive predates the client reading EXIF, and HEIC
 * keeps its metadata in ISO-BMFF boxes the client parser does not read — libvips
 * does.
 *
 * `taken_at` staying null after an attempt is a valid answer (a screenshot has
 * no EXIF), so the marker for "already tried" is a separate column: rows are
 * only considered while `preview_updated_at` is set, which every completed
 * upload has. Anything genuinely dateless is re-examined at most once a night
 * and costs one HEAD-sized read.
 */
export async function backfillTakenAt(
  event: H3Event,
  opts: { dryRun?: boolean; limit?: number } = {},
): Promise<MaintenanceResult> {
  const result = empty(opts.dryRun ?? false)
  const db = adminDb(event)
  const limit = opts.limit ?? 40

  const { data: files, error } = await db
    .from('files')
    .select('id, mime_type, size_bytes')
    .eq('status', 'ready')
    .is('taken_at', null)
    .is('deleted_at', null)
    .like('mime_type', 'image/%')
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) {
    result.errors.push(error.message)
    return result
  }

  // Same ceiling as the preview fallback: this reads the original.
  const candidates = (files ?? []).filter(
    (f: any) => Number(f.size_bytes) <= SERVER_PREVIEW_MAX_BYTES,
  )

  result.scanned = candidates.length
  result.hasMore = (files?.length ?? 0) === limit
  if (!candidates.length) return result
  if (result.dryRun) {
    result.removed = candidates.length
    return result
  }

  for (const file of candidates) {
    try {
      const bytes = await getObjectBytes(keyFor.original(file.id))
      if (!bytes) continue

      /*
       * libvips hands back the raw EXIF block, which the same parser the browser
       * uses can read — one implementation of "what does this tag mean", not two.
       */
      const meta = await sharp(bytes, { failOn: 'none' }).metadata()
      const taken = meta.exif ? readExifDate(new Uint8Array(meta.exif)) : null
      if (!taken) continue

      const { error: updateError } = await db
        .from('files')
        .update({ taken_at: taken.toISOString() })
        .eq('id', file.id)

      if (updateError) result.errors.push(`${file.id}: ${updateError.message}`)
      else result.removed++
    } catch (err: any) {
      // A file libvips cannot read keeps its upload date, which is a fine answer.
      result.errors.push(`${file.id}: ${err?.message ?? 'unreadable'}`)
    }
  }

  return result
}
