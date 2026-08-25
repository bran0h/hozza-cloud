import type { H3Event } from 'h3'

/**
 * What someone's storage usage should look like, given that some of it is
 * already on its way out.
 *
 * `used_bytes` is kept by a trigger that fires when a file row is *deleted*, and
 * emptying the trash no longer deletes rows — it queues them, and the drain
 * removes them minutes or hours later. Reporting the raw column in the meantime
 * makes the deferral visible in the worst possible way: the trash empties, the
 * bar does not move, and an upload into the space they just cleared is still
 * refused for being over quota.
 *
 * So queued bytes are subtracted everywhere usage is reported or enforced. The
 * number is a little optimistic for as long as the queue takes to drain — the
 * bytes really are still in R2 — which is the price of a delete that looks like
 * a delete. It can only ever err in the direction of letting somebody use space
 * that is about to be theirs anyway.
 */
export async function usageFor(
  event: H3Event,
  ownerId: string,
): Promise<{ usedBytes: number; quotaBytes: number; queuedBytes: number }> {
  const db = adminDb(event)

  const [{ data: profile }, { data: queued }] = await Promise.all([
    db.from('profiles').select('quota_bytes, used_bytes').eq('id', ownerId).maybeSingle(),
    db.rpc('pending_purge_bytes', { p_owner: ownerId }),
  ])

  const queuedBytes = Number(queued ?? 0)
  const raw = Number(profile?.used_bytes ?? 0)

  return {
    // Never below zero: the trigger and the queue are two moving parts, and a
    // negative usage would render as a nonsense percentage.
    usedBytes: Math.max(0, raw - queuedBytes),
    quotaBytes: Number(profile?.quota_bytes ?? 0),
    queuedBytes,
  }
}
