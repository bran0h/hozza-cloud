import { z } from 'zod'

const Body = z.object({ password: z.string().min(1).max(200) })

/**
 * Password gate for a public link.
 *
 * Deliberately slow-ish and unhelpful on failure: no distinction between a bad
 * password and a bad token, and a fixed 400ms floor so timing does not reveal
 * whether the link exists.
 */
export default defineEventHandler(async (event) => {
  const started = Date.now()
  const token = getRouterParam(event, 'token')!
  const { password } = await parseBody(event, Body)

  const { data: share } = await adminDb(event)
    .from('folder_shares')
    .select('id, password_hash, revoked_at, expires_at')
    .eq('token', token)
    .eq('audience', 'public')
    .maybeSingle()

  const settle = async () => {
    const elapsed = Date.now() - started
    if (elapsed < 400) await new Promise((r) => setTimeout(r, 400 - elapsed))
  }

  const expired = share?.expires_at ? new Date(share.expires_at) < new Date() : false
  const ok = Boolean(
    share &&
    !share.revoked_at &&
    !expired &&
    share.password_hash &&
    (await verifyPassword(password, share.password_hash)),
  )

  await settle()
  if (!ok) throw createError({ statusCode: 401, message: 'Incorrect password' })

  grantShareAccess(event, share!.id)
  await audit(event, 'share.unlock', 'share', share!.id)
  return { ok: true }
})
