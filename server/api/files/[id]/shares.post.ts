import { randomBytes } from 'node:crypto'
import { z } from 'zod'

/**
 * Public links only.
 *
 * An email share would have to make the file readable through RLS — new policy
 * paths on `files` for a share that names no folder. A link needs none of that,
 * because it is resolved server-side with the service role. Sharing a file with
 * a named person still means sharing a folder, for now.
 */
const Body = z.object({
  audience: z.literal('public').default('public'),
  expiresAt: z.string().datetime().nullish(),
  password: z.string().min(4).max(200).nullish(),
})

/**
 * Server-side only, like folder shares: tokens must come from a CSPRNG and
 * passwords must be hashed, neither of which the browser can be trusted with.
 */
export default defineEventHandler(async (event) => {
  const user = await requireCloud(event)
  const fileId = getRouterParam(event, 'id')!
  const body = await parseBody(event, Body)

  const db = adminDb(event)
  const { data: file } = await db
    .from('files')
    .select('id, name, folder_id, status')
    .eq('id', fileId)
    .is('deleted_at', null)
    .maybeSingle()

  if (!file) throw createError({ statusCode: 404, message: 'File not found' })

  // The folder's owner decides — the same person who could share the folder.
  if ((await folderPermission(event, file.folder_id)) !== 'owner') {
    throw createError({ statusCode: 404, message: 'File not found' })
  }

  // A link to a file still being uploaded would open onto nothing.
  if (file.status !== 'ready') {
    throw createError({ statusCode: 409, message: 'That file has not finished uploading' })
  }

  // 32 bytes: long enough that guessing is not a strategy, and base64url so it
  // survives a URL untouched.
  const token = randomBytes(32).toString('base64url')

  const { data, error } = await db
    .from('folder_shares')
    .insert({
      // No folder: a file link says nothing about where the file lives. The
      // one-target constraint enforces the pairing.
      folder_id: null,
      file_id: fileId,
      created_by: user.id,
      audience: 'public',
      token,
      // Read only. "Upload" has no meaning for a single file.
      permission: 'read',
      expires_at: body.expiresAt ?? null,
      password_hash: body.password ? await hashPassword(body.password) : null,
    })
    .select('id, token, expires_at, permission')
    .single()

  if (error) throw mapDbError(error)

  await audit(event, 'file.share.create', 'file', fileId, {
    name: file.name,
    hasPassword: Boolean(body.password),
    expiresAt: body.expiresAt ?? null,
  })

  return { ...data, hasPassword: Boolean(body.password) }
})
