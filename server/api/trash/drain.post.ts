/**
 * Deletes one more batch of the caller's queued items.
 *
 * The queue is drained by whoever gets there first. The nightly task guarantees
 * it happens; this is what makes it happen *now* while someone is looking at
 * the page, so a trash they emptied does not sit there until 03:00.
 *
 * Safe to call at any time and safe to call twice: it only ever touches rows
 * this caller has already asked to have deleted, and an empty queue is a no-op.
 * Nothing here depends on the browser staying — if the tab closes mid-drain the
 * rows are still queued, and the next caller or the task picks them up.
 */
const BATCH = 40

export default defineEventHandler(async (event) => {
  const user = await requireCloud(event)

  const run = await purgeRequested(event, { limit: BATCH, ownerId: user.id })
  if (run.errors.length) console.warn('[trash] drain reported', run.errors)

  return {
    deleted: run.removed,
    objectsDeleted: run.objectsDeleted,
    bytesReclaimed: run.bytesReclaimed,
    hasMore: run.hasMore,
  }
})
