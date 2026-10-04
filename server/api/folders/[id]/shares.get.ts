export default defineEventHandler(async (event) => {
  await requireCloud(event)
  const folderId = getRouterParam(event, 'id')!

  // Only the owner may see who a folder is shared with — recipients must not be
  // able to enumerate each other.
  if ((await folderPermission(event, folderId)) !== 'owner') {
    throw createError({ statusCode: 404, message: 'Folder not found' })
  }

  const { data } = await adminDb(event)
    .from('folder_shares')
    .select(
      'id, audience, email, token, permission, expires_at, created_at, last_accessed_at, password_hash',
    )
    .eq('folder_id', folderId)
    .is('revoked_at', null)
    .order('created_at', { ascending: false })

  // The hash never leaves the server; the client only needs to know one is set.
  return (data ?? []).map(({ password_hash, ...s }) => ({
    ...s,
    hasPassword: Boolean(password_hash),
  }))
})
