import { randomBytes } from 'node:crypto'
import { z } from 'zod'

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
  const user = await requireUser(event)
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

  await audit(event, 'share.create', 'folder', folderId, {
    audience: 'email',
    count: created.length,
    permission: body.permission,
  })
  return created
})
