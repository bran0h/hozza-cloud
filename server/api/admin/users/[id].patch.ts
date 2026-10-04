import { z } from 'zod'

const Body = z.object({
  // 0 means "no uploads", which is a legitimate way to freeze an account.
  quotaBytes: z.number().int().min(0).max(1_099_511_627_776),
})

/**
 * Quota changes, audited. Roles are not edited here any more: they are managed at
 * auth.hozza.dev, where one list covers every app.
 */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const id = getRouterParam(event, 'id')!
  const body = await parseBody(event, Body)
  const db = adminDb(event)

  const { data: target } = await db
    .from('profiles')
    .select('id, email, quota_bytes')
    .eq('id', id)
    .maybeSingle()

  if (!target) throw createError({ statusCode: 404, message: 'No such user' })

  const { error } = await db
    .from('profiles')
    .update({ updated_at: new Date().toISOString(), quota_bytes: body.quotaBytes })
    .eq('id', id)
  if (error) throw createError({ statusCode: 500, message: error.message })

  if (body.quotaBytes !== Number(target.quota_bytes)) {
    await audit(event, 'user.quota', 'user', id, {
      email: target.email,
      from: Number(target.quota_bytes),
      to: body.quotaBytes,
    })
  }

  return { ok: true }
})
