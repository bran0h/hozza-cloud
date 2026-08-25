import { z } from 'zod'

const Body = z.object({
  task: z
    .enum([
      'purge-requested',
      'purge-trash',
      'sweep-uploads',
      'backfill-previews',
      'backfill-dates',
      'both',
    ])
    .default('both'),
  dryRun: z.boolean().default(false),
})

/**
 * Runs the storage maintenance routines.
 *
 * Two ways in, because how it gets scheduled depends on the host: an admin can
 * trigger it from the app, and an external scheduler can call it with
 * `Authorization: Bearer <NUXT_CRON_SECRET>` — a platform with no persistent
 * process has no other way to run a cron.
 */
export default defineEventHandler(async (event) => {
  // Answers GET as well as POST because Vercel Cron only sends GET.
  const viaCron = await requireCronOrAdmin(event)

  const body =
    getMethod(event) === 'GET'
      ? Body.parse({
          task: (getQuery(event).task as string) || undefined,
          dryRun: String(getQuery(event).dryRun ?? '') === 'true',
        })
      : await parseBody(event, Body)
  const run = {
    purgeRequested: null as any,
    purgeTrash: null as any,
    sweepUploads: null as any,
    previews: null as any,
    dates: null as any,
  }

  /*
   * Only when asked for by name, never as part of `both`.
   *
   * The queue of deletions people requested has its own schedule — every few
   * minutes, at /api/cron/purge-queue — because somebody is waiting on it. Doing
   * it here as well would mean the nightly run competing with that one for the
   * same rows to no purpose. This stays as a way to force it by hand.
   */
  if (body.task === 'purge-requested') {
    run.purgeRequested = await purgeRequested(event, { dryRun: body.dryRun })
  }
  if (body.task === 'purge-trash' || body.task === 'both') {
    run.purgeTrash = await purgeTrash(event, { dryRun: body.dryRun })
  }
  if (body.task === 'sweep-uploads' || body.task === 'both') {
    run.sweepUploads = await sweepPendingUploads(event, { dryRun: body.dryRun })
  }
  /*
   * Thumbnails the browser could not make. Last, and small: each decode holds a
   * whole image in memory, and this shares its invocation with the purge.
   */
  if (body.task === 'backfill-previews' || body.task === 'both') {
    run.previews = await backfillPreviews(event, { dryRun: body.dryRun })
  }
  // Photographs that predate the timeline, and HEICs whose metadata the browser
  // cannot read.
  if (body.task === 'backfill-dates' || body.task === 'both') {
    run.dates = await backfillTakenAt(event, { dryRun: body.dryRun })
  }

  if (!body.dryRun) {
    await audit(event, 'maintenance.run', 'system', undefined, {
      task: body.task,
      viaCron,
      requested: run.purgeRequested?.removed ?? 0,
      purged: run.purgeTrash?.removed ?? 0,
      swept: run.sweepUploads?.removed ?? 0,
      recovered: run.sweepUploads?.recovered ?? 0,
      previews: run.previews?.removed ?? 0,
      dated: run.dates?.removed ?? 0,
    })
  }

  /*
   * `hasMore` means the batch filled up. Batches are small so a run always
   * finishes inside a serverless timeout; the caller can simply run it again,
   * or leave it to the next scheduled tick.
   */
  return {
    ...run,
    dryRun: body.dryRun,
    hasMore: Boolean(
      run.purgeTrash?.hasMore ||
      run.sweepUploads?.hasMore ||
      run.previews?.hasMore ||
      run.dates?.hasMore,
    ),
  }
})
