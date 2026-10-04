import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { folderSharedEmail } from '~~/server/emails/folderShared'

const Body = z.discriminatedUnion('audience', [
  z.object({
    audience: z.literal('public'),
    permission: z.enum(['read', 'upload']).default('read'),
    expiresAt: z.string().datetime().nullish(),
    password: z.string().min(4).max(200).nullish(),
  }),
  z.object({
    audience: z.literal('email'),
    permission: z.enum(['read', 'upload']).default('read'),
    expiresAt: z.string().datetime().nullish(),
    emails: z.array(z.string().email()).min(1).max(50),
  }),
])

/**
 * Share creation is server-side only (INSERT on folder_shares is revoked from
 * `authenticated` in migration 121500): tokens must come from a CSPRNG and
 * passwords must be hashed, neither of which can be enforced in the browser.
 */
export default defineEventHandler(async (event) => {
  const user = await requireCloud(event)
  const folderId = getRouterParam(event, 'id')!
  const body = await parseBody(event, Body)

  if ((await folderPermission(event, folderId)) !== 'owner') {
    throw createError({ statusCode: 404, message: 'Folder not found' })
  }

  const db = adminDb(event)

  if (body.audience === 'public') {
    // 32 bytes: long enough that guessing is not a strategy, and base64url so
    // it survives a URL untouched.
    const token = randomBytes(32).toString('base64url')

    const { data, error } = await db
      .from('folder_shares')
      .insert({
        folder_id: folderId,
        created_by: user.id,
        audience: 'public',
        token,
        permission: body.permission,
        expires_at: body.expiresAt ?? null,
        password_hash: body.password ? await hashPassword(body.password) : null,
      })
      .select('id, token, permission, expires_at')
      .single()

    if (error) throw mapDbError(error)
    await audit(event, 'share.create', 'folder', folderId, {
      audience: 'public',
      permission: body.permission,
    })
    return { ...data, hasPassword: Boolean(body.password) }
  }

  // Email shares: one row per address, and re-sharing an address that is
  // already invited updates it rather than colliding on the unique index.
  const created = []
  for (const email of body.emails) {
    const { data: existing } = await db
      .from('folder_shares')
      .select('id')
      .eq('folder_id', folderId)
      .eq('audience', 'email')
      .eq('email', email)
      .is('revoked_at', null)
      .maybeSingle()

    if (existing) {
      const { data } = await db
        .from('folder_shares')
        .update({ permission: body.permission, expires_at: body.expiresAt ?? null })
        .eq('id', existing.id)
        .select('id, email, permission, expires_at')
        .single()
      created.push(data)
      continue
    }

    const { data, error } = await db
      .from('folder_shares')
      .insert({
        folder_id: folderId,
        created_by: user.id,
        audience: 'email',
        email,
        permission: body.permission,
        expires_at: body.expiresAt ?? null,
      })
      .select('id, email, permission, expires_at')
      .single()

    if (error) throw mapDbError(error)
    created.push(data)
  }

  // The recipient has to be able to open the app at all, so sharing gives them access to it.
  await grantCloudToEmails(event, body.emails)

  /*
   * Notification is best-effort and happens after the rows are written: a share
   * that exists but was not announced is recoverable by sending the link
   * manually, whereas failing the request would leave the owner thinking they
   * had not shared it at all.
   *
   * `emailed` is reported back so the UI can say which it was.
   */
  const { data: folderRow } = await db
    .from('folders')
    .select('name')
    .eq('id', folderId)
    .maybeSingle()
  const { data: sender } = await db
    .from('profiles')
    .select('full_name, email')
    .eq('id', user.id)
    .maybeSingle()

  const origin = useRuntimeConfig().public.siteUrl || getRequestURL(event).origin
  const { subject, html } = folderSharedEmail({
    folderName: folderRow?.name ?? 'a folder',
    sharedByName: sender?.full_name ?? '',
    sharedByEmail: sender?.email ?? user.email ?? '',
    url: `${origin}/drive/${folderId}`,
    canUpload: body.permission === 'upload',
    expiresAt: body.expiresAt ?? null,
  })

  const notified: string[] = []
  const notNotified: string[] = []
  for (const row of created) {
    const address = (row as any)?.email
    if (!address) continue
    const result = await sendMail({ to: address, subject, html, replyTo: sender?.email })
    ;(result.sent ? notified : notNotified).push(address)
  }

  await audit(event, 'share.create', 'folder', folderId, {
    audience: 'email',
    count: created.length,
    permission: body.permission,
    notified: notified.length,
  })

  return { shares: created, emailed: notified.length, notEmailed: notNotified }
})
