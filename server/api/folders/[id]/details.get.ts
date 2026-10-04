/** Everything known about one folder, for the details modal. */
export default defineEventHandler(async (event) => {
  await requireCloud(event)
  const folderId = getRouterParam(event, 'id')!
  const permission = await requireFolderRead(event, folderId)
  const db = adminDb(event)
  const rlsDb = await userDb(event)

  const { data: folder } = await db
    .from('folders')
    .select('id, name, parent_id, owner_id, ancestor_ids, depth, created_at, updated_at')
    .eq('id', folderId)
    .is('deleted_at', null)
    .maybeSingle()

  if (!folder) throw createError({ statusCode: 404, message: 'Folder not found' })

  const [{ data: owner }, { data: sizeRows }, { count: subfolderCount }] = await Promise.all([
    db
      .from('profiles')
      .select('id, email, full_name, avatar_url')
      .eq('id', folder.owner_id)
      .maybeSingle(),
    rlsDb.rpc('folder_size', { p_folder_id: folderId }),
    db
      .from('folders')
      .select('id', { count: 'exact', head: true })
      .eq('parent_id', folderId)
      .is('deleted_at', null),
  ])

  // Only the owner may learn how a folder is shared; a recipient seeing the
  // count would leak that other people have access.
  let shareCount: number | null = null
  if (permission === 'owner') {
    const { count } = await db
      .from('folder_shares')
      .select('id', { count: 'exact', head: true })
      .eq('folder_id', folderId)
      .is('revoked_at', null)
    shareCount = count ?? 0
  }

  const total = (sizeRows as any)?.[0]
  const path = await buildPath(db, folder)

  return {
    kind: 'folder' as const,
    id: folder.id,
    name: folder.name,
    sizeBytes: Number(total?.size_bytes ?? 0),
    fileCount: Number(total?.file_count ?? 0),
    subfolderCount: subfolderCount ?? 0,
    depth: folder.depth,
    isRoot: folder.parent_id === null,
    createdAt: folder.created_at,
    updatedAt: folder.updated_at,
    owner,
    path,
    shareCount,
    permission,
  }
})
