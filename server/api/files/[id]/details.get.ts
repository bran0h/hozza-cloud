/**
 * Everything known about one file, for the details modal.
 *
 * A separate endpoint rather than fattening every listing row: checksum, the
 * folder path and the storage key are wanted for one file at a time, not for
 * every row in a grid of two hundred.
 */
export default defineEventHandler(async (event) => {
  await requireCloud(event)
  const fileId = getRouterParam(event, 'id')!
  const db = adminDb(event)

  const { data: file } = await db
    .from('files')
    .select(
      'id, folder_id, owner_id, name, extension, mime_type, size_bytes, checksum, status, width, height, duration_seconds, preview_status, preview_updated_at, created_at, updated_at',
    )
    .eq('id', fileId)
    .is('deleted_at', null)
    .maybeSingle()

  if (!file) throw createError({ statusCode: 404, message: 'File not found' })
  const permission = await requireFolderRead(event, file.folder_id)

  const [{ data: owner }, { data: folder }] = await Promise.all([
    db
      .from('profiles')
      .select('id, email, full_name, avatar_url')
      .eq('id', file.owner_id)
      .maybeSingle(),
    db.from('folders').select('id, name, ancestor_ids').eq('id', file.folder_id).maybeSingle(),
  ])

  const path = await buildPath(db, folder)

  return {
    kind: 'file' as const,
    id: file.id,
    name: file.name,
    extension: file.extension,
    mimeType: file.mime_type,
    sizeBytes: Number(file.size_bytes),
    checksum: file.checksum,
    status: file.status,
    width: file.width,
    height: file.height,
    durationSeconds: file.duration_seconds ? Number(file.duration_seconds) : null,
    previewStatus: file.preview_status,
    previewUpdatedAt: file.preview_updated_at,
    createdAt: file.created_at,
    updatedAt: file.updated_at,
    owner,
    folder: folder ? { id: folder.id, name: folder.name } : null,
    path,
    permission,
  }
})
