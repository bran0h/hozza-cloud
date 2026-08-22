import { z } from 'zod'
import type { Database } from '~~/types/database.types'

const Body = z.object({
  permission: z.enum(['read', 'upload']).optional(),
  expiresAt: z.string().datetime().nullish(),
  password: z.string().min(4).max(200).nullable().optional(),
})

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const shareId = getRouterParam(event, 'id')!
  const body = await parseBody(event, Body)

  const db = adminDb(event)
  const { data: share } = await db
    .from('folder_shares')
    .select('id, folder_id, audience')
    .eq('id', shareId)
    .is('revoked_at', null)
    .maybeSingle()
  if (!share) throw createError({ statusCode: 404, message: 'Share not found' })

  if ((await folderPermission(event, share.folder_id)) !== 'owner') {
    throw createError({ statusCode: 404, message: 'Share not found' })
  }

  const patch: Database['public']['Tables']['folder_shares']['Update'] = {}
  if (body.permission !== undefined) patch.permission = body.permission
  if (body.expiresAt !== undefined) patch.expires_at = body.expiresAt
  if (body.password !== undefined) {
    if (share.audience !== 'public') {
      throw createError({ statusCode: 400, message: 'Only public links can carry a password' })
    }
    // null clears it; a string sets a new one. There is no "keep current"
    // value, which is why the field is optional rather than nullable-only.
    patch.password_hash = body.password === null ? null : await hashPassword(body.password)
  }

  if (!Object.keys(patch).length)
    throw createError({ statusCode: 400, message: 'Nothing to update' })

  const { data, error } = await db
    .from('folder_shares')
    .update(patch)
    .eq('id', shareId)
    .select('id, permission, expires_at')
    .single()
  if (error) throw mapDbError(error)

  await audit(event, 'share.update', 'share', shareId, {
    permission: patch.permission ?? null,
    expiresAt: patch.expires_at ?? null,
    // Never write a password hash into the audit trail.
    passwordChanged: patch.password_hash !== undefined,
  })
  return data
})
