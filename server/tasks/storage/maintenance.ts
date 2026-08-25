import { purgeTrash, sweepPendingUploads } from '../../utils/maintenance'

/**
 * Nightly storage upkeep.
 *
 * Without it, soft delete means every deletion is permanent storage cost: the
 * row is hidden, the R2 object stays, and the owner's quota is never given
 * back. Abandoned uploads leave reserved rows behind in the same way.
 *
 * Housekeeping only — work nobody is sitting and waiting for. Deletions someone
 * asked for outright are drained by `/api/cron/purge-queue` every few minutes
 * instead: once a day would mean a trash emptied in the morning still costing
 * money at midnight.
 */
export default defineTask({
  meta: {
    // Nitro derives the registered name from the file path, not from here:
    // server/tasks/storage/maintenance.ts becomes `storage:maintenance`.
    // As server/tasks/storage-maintenance.ts it registered as
    // `storage-maintenance` and the schedule referenced a task that did not
    // exist — a warning at build, and silence at 03:00.
    name: 'storage:maintenance',
    description: 'Purge expired trash and clear abandoned uploads',
  },
  async run() {
    // Tasks have no request, and both routines only need the runtime config
    // and the service-role client that `adminDb` builds from it.
    const event = { context: {} } as never

    const purged = await purgeTrash(event)
    const swept = await sweepPendingUploads(event)

    const summary = {
      purgedFiles: purged.removed,
      purgedObjects: purged.objectsDeleted,
      bytesReclaimed: purged.bytesReclaimed,
      sweptRows: swept.removed,
      recoveredRows: swept.recovered,
      errors: [...purged.errors, ...swept.errors],
    }

    if (summary.errors.length) console.warn('[storage:maintenance]', summary)
    else console.log('[storage:maintenance]', summary)

    return { result: summary }
  },
})
