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

  const permission = await folderPermission(event, folderId) as FolderPermission | null
  if (!permission) throw createError({ statusCode: 404, message: 'Folder not found' })

  const rlsDb = await userDb(event)

  const { data: folder } = await db
    .from('folders')
    .select('id, name, parent_id, ancestor_ids, owner_id, created_at, updated_at')
    .eq('id', folderId).is('deleted_at', null).single()

  if (!folder) throw createError({ statusCode: 404, message: 'Folder not found' })

  const [{ data: crumbRows }, { data: folders }, { data: files }, { data: childSizes }, { data: ownSize }] = await Promise.all([
    folder.ancestor_ids.length
      ? db.from('folders').select('id, name').in('id', folder.ancestor_ids)
      : Promise.resolve({ data: [] as any[] }),
    db.from('folders')
      .select('id, name, created_at, updated_at')
      .eq('parent_id', folderId).is('deleted_at', null)
      .order('name'),
    db.from('files')
      .select('id, name, extension, mime_type, size_bytes, status, preview_status, width, height, duration_seconds, owner_id, created_at, updated_at')
      .eq('folder_id', folderId).is('deleted_at', null)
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

  const sizeByFolder = new Map<string, { size: number, files: number }>(
    (childSizes ?? []).map((r: any) => [
      r.folder_id as string,
      { size: Number(r.size_bytes), files: Number(r.file_count) },
    ]),
  )

  const total = (ownSize as any)?.[0]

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
    folders: (folders ?? []).map((f: any) => ({
      ...f,
      size_bytes: sizeByFolder.get(f.id)?.size ?? 0,
      file_count: sizeByFolder.get(f.id)?.files ?? 0,
    })),
    files: files ?? [],
    isRoot: folder.parent_id === null,
  }
})
