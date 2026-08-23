import { z } from 'zod'

const Body = z
  .object({
    role: z.enum(['admin', 'user']).optional(),
    // 0 means "no uploads", which is a legitimate way to freeze an account.
    quotaBytes: z.number().int().min(0).max(1_099_511_627_776).optional(),
  })
  .refine((b) => b.role !== undefined || b.quotaBytes !== undefined, {
    message: 'Nothing to change',
  })

/**
 * Role and quota changes. Both are audited: a promotion is the single most
 * consequential thing that happens in this app, and "who made them an admin"
 * needs an answer that is not "someone, at some point".
 */
export default defineEventHandler(async (event) => {
  const actor = await requireAdmin(event)
  const id = getRouterParam(event, 'id')!
  const body = await parseBody(event, Body)
  const db = adminDb(event)

  const { data: target } = await db
    .from('profiles')
    .select('id, email, role, quota_bytes, used_bytes')
    .eq('id', id)
    .maybeSingle()

  if (!target) throw createError({ statusCode: 404, message: 'No such user' })

  if (body.role && body.role !== target.role) {
    /*
     * Two ways to lock everyone out, both worth refusing:
     *  - demoting yourself, which takes effect immediately on the next request
     *  - demoting the last admin, leaving an app nobody can administer
     */
    if (target.id === actor.id) {
      throw createError({ statusCode: 400, message: 'You cannot change your own role' })
    }
    if (target.role === 'admin' && body.role === 'user') {
      const { count } = await db
        .from('profiles')
        .select('id', { count: 'exact', head: true })
        .eq('role', 'admin')
      if ((count ?? 0) <= 1) {
        throw createError({ statusCode: 400, message: 'That is the only admin left' })
      }
    }
  }

  const patch = {
    updated_at: new Date().toISOString(),
    ...(body.role ? { role: body.role } : {}),
    ...(body.quotaBytes !== undefined ? { quota_bytes: body.quotaBytes } : {}),
  }

  const { error } = await db.from('profiles').update(patch).eq('id', id)
  if (error) throw createError({ statusCode: 500, message: error.message })

  if (body.role && body.role !== target.role) {
    await audit(event, 'user.role', 'user', id, {
      email: target.email,
      from: target.role,
      to: body.role,
    })
  }
  if (body.quotaBytes !== undefined && body.quotaBytes !== Number(target.quota_bytes)) {
    await audit(event, 'user.quota', 'user', id, {
      email: target.email,
      from: Number(target.quota_bytes),
      to: body.quotaBytes,
    })
  }

  return { ok: true }
})
