import { z } from 'zod'

const Query = z.object({
  /** Prefix, so `share` matches share.create / share.update / share.revoke. */
  action: z.string().max(64).optional(),
  actor: z.string().max(320).optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})

/**
 * The trail, newest first.
 *
 * Keyset pagination on the id rather than an offset: the table only ever grows
 * at the head, and an offset walk would show the same row twice as soon as
 * anything happened mid-read.
 */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const q = Query.parse(getQuery(event))

  let query = adminDb(event)
    .from('audit_events')
    .select('id, created_at, actor_id, actor_email, action, subject_type, subject_id, metadata, ip')
    .order('id', { ascending: false })
    .limit(q.limit)

  if (q.action) query = query.like('action', `${q.action}%`)
  if (q.actor) query = query.ilike('actor_email', `%${q.actor}%`)
  if (q.before) query = query.lt('id', q.before)

  const { data, error } = await query
  if (error) throw createError({ statusCode: 500, message: error.message })

  const events = (data ?? []).map((e: any) => ({ ...e, ip: e.ip ? String(e.ip) : null }))

  return {
    events,
    // Only meaningful when the page came back full; otherwise this is the end.
    nextBefore: events.length === q.limit ? events[events.length - 1]!.id : null,
  }
})
