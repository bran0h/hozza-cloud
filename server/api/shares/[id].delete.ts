/**
 * Revoke rather than delete: `revoked_at` keeps the row for the audit trail and
 * stops the token being reissued to someone else by chance.
 */
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const shareId = getRouterParam(event, 'id')!
  const db = adminDb(event)

  const { data: share } = await db
    .from('folder_shares')
    .select('id, folder_id')
    .eq('id', shareId)
    .is('revoked_at', null)
    .maybeSingle()
  if (!share) throw createError({ statusCode: 404, message: 'Share not found' })

  if ((await folderPermission(event, share.folder_id)) !== 'owner') {
    throw createError({ statusCode: 404, message: 'Share not found' })
  }

  const { error } = await db
    .from('folder_shares')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', shareId)
  if (error) throw mapDbError(error)

  await audit(event, 'share.revoke', 'share', shareId, { folderId: share.folder_id })
  return { ok: true }
})
