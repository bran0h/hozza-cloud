/**
 * The links on one file.
 *
 * Password hashes never leave the server; the client is told only whether one
 * is set, which is all the dialog needs to say "leave blank to keep it".
 */
export default defineEventHandler(async (event) => {
  await requireCloud(event)
  const fileId = getRouterParam(event, 'id')!

  const db = adminDb(event)
  const { data: file } = await db
    .from('files')
    .select('folder_id')
    .eq('id', fileId)
    .is('deleted_at', null)
    .maybeSingle()

  if (!file) throw createError({ statusCode: 404, message: 'File not found' })
  if ((await folderPermission(event, file.folder_id)) !== 'owner') {
    throw createError({ statusCode: 404, message: 'File not found' })
  }

  const { data } = await db
    .from('folder_shares')
    .select(
      'id, audience, email, token, permission, expires_at, created_at, last_accessed_at, password_hash',
    )
    .eq('file_id', fileId)
    .is('revoked_at', null)
    .order('created_at')

  return (data ?? []).map(({ password_hash, ...rest }) => ({
    ...rest,
    hasPassword: Boolean(password_hash),
  }))
})
