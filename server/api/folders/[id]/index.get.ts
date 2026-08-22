import type { FolderPermission } from '~~/shared/types'

/**
 * One round-trip for everything a folder view needs: the folder itself, its
 * breadcrumb trail, subfolders, files, and the caller's permission.
 *
 * `id` may be the literal string `root`, which resolves to the caller's own
 * root folder — the client does not need to know its id to make the first call.
 */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const idParam = getRouterParam(event, 'id')!
  const db = adminDb(event)

  // Provisions the profile and root folder if this account predates the
  // signup trigger, rather than dead-ending on "no root folder".
  const folderId = idParam === 'root' ? await ensureProvisioned(event, user) : idParam

  const permission = (await folderPermission(event, folderId)) as FolderPermission | null
  if (!permission) throw createError({ statusCode: 404, message: 'Folder not found' })

  const rlsDb = await userDb(event)

  const { data: folder } = await db
    .from('folders')
    .select('id, name, parent_id, ancestor_ids, owner_id, created_at, updated_at')
    .eq('id', folderId)
    .is('deleted_at', null)
    .single()

  if (!folder) throw createError({ statusCode: 404, message: 'Folder not found' })

  const [
    { data: crumbRows },
    { data: folders },
    { data: files },
    { data: childSizes },
    { data: ownSize },
  ] = await Promise.all([
    folder.ancestor_ids.length
      ? db.from('folders').select('id, name').in('id', folder.ancestor_ids)
      : Promise.resolve({ data: [] as any[] }),
    db
      .from('folders')
      .select('id, name, owner_id, created_at, updated_at')
      .eq('parent_id', folderId)
      .is('deleted_at', null)
      .order('name'),
    db
      .from('files')
      .select(
        'id, name, extension, mime_type, size_bytes, status, preview_status, width, height, duration_seconds, owner_id, created_at, updated_at',
      )
      .eq('folder_id', folderId)
      .is('deleted_at', null)
      .order('name'),
    // Recursive sizes for every subfolder in one call rather than one per row.
    // These go through the *user* client: both functions gate on
    // can_read_folder(), which needs auth.uid() from the caller's JWT.
    rlsDb.rpc('folder_child_sizes', { p_parent_id: folderId }),
    rlsDb.rpc('folder_size', { p_folder_id: folderId }),
  ])

  // `in()` does not preserve order, so re-sort by the ancestor chain. Only the
  // segments the caller can actually see are included — someone with a share on
  // a subfolder must not learn the names of folders above it.
  const byId = new Map((crumbRows ?? []).map((r: any) => [r.id, r]))
  const breadcrumbs = folder.ancestor_ids
    .map((id: string) => byId.get(id))
    .filter(Boolean)
    .map((r: any) => ({ id: r.id, name: r.name }))

  // Who uploaded what. One lookup for every distinct owner in the listing
  // rather than a join per row, and it is the same handful of people in
  // practice.
  const ownerIds = [
    ...new Set(
      [
        ...(folders ?? []).map((f: any) => f.owner_id),
        ...(files ?? []).map((f: any) => f.owner_id),
      ].filter(Boolean),
    ),
  ]

  const { data: owners } = ownerIds.length
    ? await db.from('profiles').select('id, email, full_name, avatar_url').in('id', ownerIds)
    : { data: [] as any[] }

  const ownerById = new Map((owners ?? []).map((o: any) => [o.id, o]))
  const withOwner = (row: any) => ({
    ...row,
    owner: ownerById.get(row.owner_id) ?? null,
  })

  const sizeByFolder = new Map<string, { size: number; files: number }>(
    (childSizes ?? []).map((r: any) => [
      r.folder_id as string,
      { size: Number(r.size_bytes), files: Number(r.file_count) },
    ]),
  )

  const total = (ownSize as any)?.[0]

  // Folders shared with this user by email, surfaced only at their own root so
  // a non-admin lands somewhere useful instead of an empty drive. Only
  // top-level shares are listed; descendants are reached by navigating in.
  let sharedWithMe: any[] = []
  if (folder.parent_id === null && user.email) {
    const { data: shares } = await db
      .from('folder_shares')
      .select(
        'folder_id, permission, folders!inner(id, name, owner_id, deleted_at, created_at, updated_at)',
      )
      .eq('audience', 'email')
      .eq('email', user.email)
      .is('revoked_at', null)
      .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)

    const owned = new Set<string>()
    for (const row of shares ?? []) {
      const f: any = (row as any).folders
      if (!f || f.deleted_at || f.owner_id === user.id || owned.has(f.id)) continue
      owned.add(f.id)
      sharedWithMe.push({
        id: f.id,
        name: f.name,
        permission: (row as any).permission,
        created_at: f.created_at,
        updated_at: f.updated_at,
        size_bytes: 0,
        file_count: 0,
      })
    }

    if (sharedWithMe.length) {
      const sizes = await Promise.all(
        sharedWithMe.map((f) => rlsDb.rpc('folder_size', { p_folder_id: f.id })),
      )
      sharedWithMe = sharedWithMe.map((f, i) => {
        const row = (sizes[i]?.data as any)?.[0]
        return {
          ...f,
          size_bytes: Number(row?.size_bytes ?? 0),
          file_count: Number(row?.file_count ?? 0),
        }
      })
    }
  }

  return {
    permission,
    folder: {
      id: folder.id,
      name: folder.name,
      parentId: folder.parent_id,
      sizeBytes: Number(total?.size_bytes ?? 0),
      fileCount: Number(total?.file_count ?? 0),
    },
    breadcrumbs,
    folders: (folders ?? []).map((f: any) =>
      withOwner({
        ...f,
        size_bytes: sizeByFolder.get(f.id)?.size ?? 0,
        file_count: sizeByFolder.get(f.id)?.files ?? 0,
      }),
    ),
    files: (files ?? []).map(withOwner),
    sharedWithMe,
    isRoot: folder.parent_id === null,
  }
})
