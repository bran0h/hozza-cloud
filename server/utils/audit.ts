import type { H3Event } from 'h3'
import type { Json } from '~~/types/database.types'

/**
 * Append-only trail for the actions worth being able to reconstruct later:
 * role changes, share grants and revocations, deletions, icon edits.
 *
 * Deliberately never throws — an audit write failing must not take down the
 * operation it was recording.
 */
export async function audit(
  event: H3Event,
  action: string,
  subjectType?: string,
  subjectId?: string,
  metadata: Record<string, Json> = {},
) {
  try {
    const user = await currentUser(event)
    await adminDb(event)
      .from('audit_events')
      .insert({
        actor_id: user?.id ?? null,
        actor_email: user?.email ?? null,
        action,
        subject_type: subjectType ?? null,
        subject_id: subjectId ?? null,
        metadata,
        ip: getRequestIP(event, { xForwardedFor: true }) ?? null,
      })
  } catch (err) {
    console.error('[audit] failed to record', action, err)
  }
}
