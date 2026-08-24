import { z } from 'zod'

const Body = z.object({ password: z.string().min(1).max(200) })

/**
 * Password gate for a public link.
 *
 * Deliberately slow-ish and unhelpful on failure: no distinction between a bad
 * password and a bad token, and a fixed 400ms floor so timing does not reveal
 * whether the link exists.
 *
 * The 400ms floor slows a guess; it does not stop one. Unlimited slow attempts
 * still walk an eight-character password eventually, so failures are counted
 * and the link stops answering for a while.
 */

/** Failures within the window before the link stops answering. */
const MAX_FAILURES = 10
const WINDOW_MINUTES = 15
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

  /*
   * Recent failures, counted from the audit trail rather than a new column.
   *
   * There is nowhere else to keep this: a serverless handler has no memory
   * between requests, so an in-process counter would reset on every cold start
   * and count nothing. The trail is written anyway, and a brute-force attempt
   * being visible in it afterwards is a feature.
   *
   * Counted per share, which does mean someone can lock a link for fifteen
   * minutes by failing at it ten times. That is a smaller harm than the link
   * being guessable, and the window is short.
   */
  if (share) {
    const since = new Date(Date.now() - WINDOW_MINUTES * 60_000).toISOString()
    const { count } = await adminDb(event)
      .from('audit_events')
      .select('id', { count: 'exact', head: true })
      .eq('action', 'share.password.fail')
      .eq('subject_id', share.id)
      .gte('created_at', since)

    if ((count ?? 0) >= MAX_FAILURES) {
      await settle()
      throw createError({
        statusCode: 429,
        message: `Too many attempts. Try again in ${WINDOW_MINUTES} minutes.`,
      })
    }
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
  if (!ok) {
    /*
     * Only recorded for a share that exists — a wrong *token* is not an attempt
     * against any particular link, and counting it would let anyone lock a link
     * they cannot even name.
     */
    if (share) {
      await audit(event, 'share.password.fail', 'share', share.id, {
        ip: getRequestIP(event, { xForwardedFor: true }) ?? null,
      })
    }
    throw createError({ statusCode: 401, message: 'Incorrect password' })
  }

  grantShareAccess(event, share!.id)
  await audit(event, 'share.unlock', 'share', share!.id)
  return { ok: true }
})
