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

  let folderId = idParam
  if (idParam === 'root') {
    const { data: root } = await db
      .from('folders').select('id')
      .eq('owner_id', user.id).is('parent_id', null).is('deleted_at', null)
      .single()
    if (!root) throw createError({ statusCode: 404, message: 'No root folder for this account' })
    folderId = root.id
  }

  const permission = await folderPermission(event, folderId) as FolderPermission | null
  if (!permission) throw createError({ statusCode: 404, message: 'Folder not found' })

  const { data: folder } = await db
    .from('folders')
    .select('id, name, parent_id, ancestor_ids, owner_id, created_at, updated_at')
    .eq('id', folderId).is('deleted_at', null).single()

  if (!folder) throw createError({ statusCode: 404, message: 'Folder not found' })

  const [{ data: crumbRows }, { data: folders }, { data: files }] = await Promise.all([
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
  ])

  // `in()` does not preserve order, so re-sort by the ancestor chain. Only the
  // segments the caller can actually see are included — someone with a share on
  // a subfolder must not learn the names of folders above it.
  const byId = new Map((crumbRows ?? []).map((r: any) => [r.id, r]))
  const breadcrumbs = folder.ancestor_ids
    .map((id: string) => byId.get(id))
    .filter(Boolean)
    .map((r: any) => ({ id: r.id, name: r.name }))

  return {
    permission,
    folder: { id: folder.id, name: folder.name, parentId: folder.parent_id },
    breadcrumbs,
    folders: folders ?? [],
    files: files ?? [],
    isRoot: folder.parent_id === null,
  }
})
