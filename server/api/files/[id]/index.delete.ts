export default defineEventHandler(async (event) => {
  const user = await requireCloud(event)
  const fileId = getRouterParam(event, 'id')!

  const db = adminDb(event)
  const { data: file } = await db
    .from('files')
    .select('id, folder_id, owner_id, name')
    .eq('id', fileId)
    .is('deleted_at', null)
    .single()
  if (!file) throw createError({ statusCode: 404, message: 'File not found' })

  const perm = await requireFolderRead(event, file.folder_id)
  const mayDelete = perm === 'owner' || (file.owner_id === user.id && perm === 'upload')
  if (!mayDelete) throw createError({ statusCode: 403, message: 'Not allowed' })

  const { error } = await db
    .from('files')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', fileId)
  if (error) throw mapDbError(error)

  await audit(event, 'file.delete', 'file', fileId, { name: file.name })
  return { ok: true }
})
