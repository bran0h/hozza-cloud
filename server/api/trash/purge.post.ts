import { z } from 'zod'

/**
 * How much this request deletes before returning.
 *
 * Everything it does not get to is left queued for the next caller. Small
 * enough to land well inside the function's limit even when every item needs
 * two R2 deletes.
 */
const INLINE_BATCH = 40

const Body = z.object({
  folderIds: z.array(z.string().uuid()).max(500).default([]),
  fileIds: z.array(z.string().uuid()).max(500).default([]),
  /** Empty the whole trash rather than naming each item. */
  all: z.boolean().default(false),
})

/**
 * Schedules items in the trash for permanent deletion, then makes a start.
 *
 * Two steps on purpose. Stamping `purge_requested_at` is one statement that
 * cannot time out and cannot be half-done, and from that moment the items are
 * out of the trash and certain to go. Only then does this delete what it can
 * inside the invocation it has.
 *
 * Doing it all inline is what failed: several hundred sequential R2 deletes ran
 * past the 60-second wall and returned a timeout over work that had partly
 * succeeded. Looping from the browser instead made each call short but tied the
 * job to the tab — navigating away, or shutting the machine down, abandoned the
 * remainder with nothing recording what was left. Writing the request down first
 * is what makes it survive the client; `/api/trash/drain` and the nightly task
 * finish it.
 *
 * Restricted to rows that are already soft-deleted **and** owned by the caller,
 * and the keys handed to R2 are derived from exactly those ids. There is no path
 * here that can reach an object belonging to anyone else.
 */
export default defineEventHandler(async (event) => {
  const user = await requireCloud(event)
  const body = await parseBody(event, Body)

  if (!body.all && !body.folderIds.length && !body.fileIds.length) {
    throw createError({ statusCode: 400, message: 'Nothing to delete' })
  }

  const db = adminDb(event)
  const now = new Date().toISOString()

  /*
   * Naming a folder means everything under it.
   *
   * The soft delete already stamped the subtree's `deleted_at`, but the purge
   * queue has to be stamped the same way or the drain deadlocks: a folder is
   * only safe to delete once no files are left beneath it, so a queued folder
   * whose children were never queued would be blocked for good — and its
   * children would sit in the trash under a parent that is no longer listed.
   */
  const folderIds = new Set(body.folderIds)
  if (!body.all && body.folderIds.length) {
    const { data: descendants } = await db
      .from('folders')
      .select('id')
      .eq('owner_id', user.id)
      .overlaps('ancestor_ids', body.folderIds)
      .not('deleted_at', 'is', null)
    for (const row of descendants ?? []) folderIds.add(row.id)
  }

  const stampFolders = async () => {
    if (!body.all && !folderIds.size) return 0
    let q = base('folders')
    if (!body.all) q = q.in('id', [...folderIds])
    return count(await q.select('id'))
  }

  const stampFiles = async () => {
    if (body.all) return count(await base('files').select('id'))

    // The files named outright, plus every trashed file inside a named folder.
    let q = base('files')
    q = folderIds.size
      ? q.or(
          `id.in.(${[...(body.fileIds.length ? body.fileIds : ['00000000-0000-0000-0000-000000000000'])].join(',')}),folder_id.in.(${[...folderIds].join(',')})`,
        )
      : q.in('id', body.fileIds)
    return count(await q.select('id'))
  }

  function base(table: 'files' | 'folders') {
    return (
      db
        .from(table)
        .update({ purge_requested_at: now })
        .eq('owner_id', user.id)
        .not('deleted_at', 'is', null)
        // Already queued is already handled; re-stamping would move it to the back
        // of an order-by-request-time queue.
        .is('purge_requested_at', null)
    )
  }

  /**
   * `select('id')` makes an update report what it touched, which is how the
   * caller learns the real number rather than the number it asked for.
   */
  function count(res: { data: unknown[] | null; error: { message: string } | null }) {
    if (res.error) throw mapDbError(res.error as any)
    return (res.data ?? []).length
  }

  // Files first: a folder cannot be deleted while files remain under it, so
  // queueing them in this order lets the very first drain make progress.
  const queuedFiles = await stampFiles()
  const queuedFolders = await stampFolders()

  await audit(event, 'trash.purge', 'batch', undefined, {
    queuedFiles,
    queuedFolders,
    all: body.all,
  })

  /*
   * A head start, so a small trash is empty by the time the response lands and
   * nobody is told to wait for a cron over four files. Its own failure is not
   * this request's failure — the items are queued either way, and saying the
   * delete failed when it is merely not finished would be a lie.
   */
  let drained = { removed: 0, hasMore: true }
  try {
    const run = await purgeRequested(event, { limit: INLINE_BATCH, ownerId: user.id })
    drained = { removed: run.removed, hasMore: run.hasMore }
    if (run.errors.length) console.warn('[trash] drain reported', run.errors)
  } catch (err: any) {
    console.warn('[trash] could not drain after queueing', err?.message)
  }

  return {
    queuedFiles,
    queuedFolders,
    queued: queuedFiles + queuedFolders,
    deleted: drained.removed,
    /** More is queued than this call got through; it will be finished. */
    hasMore: drained.hasMore,
  }
})
