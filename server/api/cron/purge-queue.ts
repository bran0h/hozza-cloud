/**
 * Drains the permanent-deletion queue. Its own job, on its own schedule.
 *
 * Separate from the nightly maintenance run rather than folded into it, because
 * the two answer to different clocks. That one is housekeeping nobody is waiting
 * for; this one clears bytes somebody has already been told are gone, so it wants
 * to run as often as the host allows.
 *
 * Daily at the moment, which is all a Vercel Hobby plan permits — sub-daily
 * schedules are rejected at deploy time there. Nothing else depends on the
 * cadence: the items are invisible from the moment they are queued, and the page
 * drains what it can while somebody is looking at it, so the schedule only
 * decides when R2 stops charging for them. On a plan that allows minute-level crons,
 * raising the schedule in vercel.json is the only change needed.
 *
 * Cheap when there is nothing to do — two counting queries and out.
 */

/**
 * How long one invocation will keep going.
 *
 * A wall-clock budget rather than a batch count: what matters is finishing well
 * inside the function's limit, and how long a batch takes depends on how R2 is
 * feeling. Anything not reached stays queued for the next run, so stopping early
 * costs nothing but time.
 */
const BUDGET_MS = 40_000

const BATCH = 40

export default defineEventHandler(async (event) => {
  const viaCron = await requireCronOrAdmin(event)

  const started = Date.now()
  const totals = { rounds: 0, removed: 0, objectsDeleted: 0, bytesReclaimed: 0 }
  const errors: string[] = []
  let hasMore = true

  while (Date.now() - started < BUDGET_MS) {
    const run = await purgeRequested(event, { limit: BATCH })
    totals.rounds++
    totals.removed += run.removed
    totals.objectsDeleted += run.objectsDeleted
    totals.bytesReclaimed += run.bytesReclaimed
    errors.push(...run.errors)
    hasMore = run.hasMore

    if (!hasMore) break
    // A round that deletes nothing while still claiming more would spin for the
    // whole budget. Something is stuck; leave it for the next run to retry.
    if (!run.removed) break
  }

  const summary = { ...totals, hasMore, viaCron, ms: Date.now() - started, errors }
  if (errors.length) console.warn('[cron:purge-queue]', summary)
  else if (totals.removed) console.log('[cron:purge-queue]', summary)

  return summary
})
