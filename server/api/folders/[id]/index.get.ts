import type { FolderPermission } from '~~/shared/types'

/**
 * One round-trip for everything a folder view needs: the folder itself, its
 * breadcrumb trail, subfolders, files, and the caller's permission.
 *
 * `id` may be the literal string `root`, which resolves to the caller's own
 * root folder — the client does not need to know its id to make the first call.
 */
export default defineEventHandler(async (event) => {
  const user = await requireCloud(event)
  const idParam = getRouterParam(event, 'id')!
  const db = adminDb(event)

  const rlsDb = await userDb(event)

  /*
   * Resolving "root" used to cost four sequential round trips — an admin check,
   * a profile read, a root-folder read and then the folder_permission RPC — for
   * roughly 250ms of the request against a Supabase in another region.
   *
   * Two facts collapse it to one: the admin flag and the root folder can be
   * fetched together, and a folder found *by* `owner_id = me` needs no
   * permission lookup, because owning it is what the query just proved.
   */
  let folderId: string
  let permission: FolderPermission

  if (idParam === 'root') {
    const [{ data: profile }, { data: root }] = await Promise.all([
      db.from('profiles').select('role').eq('id', user.id).maybeSingle(),
      db
        .from('folders')
        .select('id')
        .eq('owner_id', user.id)
        .is('parent_id', null)
        .is('deleted_at', null)
        .maybeSingle(),
    ])

    const admin = profile?.role === 'admin'
    // Prime the per-request cache so isAdmin() downstream costs nothing.
    event.context._isAdmin = admin

    if (!admin) {
      /*
       * Non-admins have no drive of their own, so "root" for them is a
       * read-only view of what has been shared with them. Returning 404 would
       * leave them on an error page immediately after signing in.
       */
      return {
        permission: 'read' as const,
        folder: { id: null, name: 'Shared with me', parentId: null },
        breadcrumbs: [],
        folders: [],
        files: [],
        sharedWithMe: await listSharedWithMe(event, user, rlsDb),
        isRoot: true,
        isVirtual: true,
      }
    }

    folderId = root?.id ?? (await ensureProvisioned(event, user))
    permission = 'owner'
  } else {
    folderId = idParam
    const resolved = (await folderPermission(event, folderId)) as FolderPermission | null
    if (!resolved) throw createError({ statusCode: 404, message: 'Folder not found' })
    permission = resolved
  }

  const { data: folder } = await db
    .from('folders')
    .select('id, name, parent_id, ancestor_ids, owner_id, created_at, updated_at')
    .eq('id', folderId)
    .is('deleted_at', null)
    .single()

  if (!folder) throw createError({ statusCode: 404, message: 'Folder not found' })

  /*
   * An admin resolves to 'owner' on every folder, which is what lets the admin
   * panel offer to browse an account's drive. Two things follow from that:
   *
   *  - it is worth recording. Reading somebody's private files is exactly the
   *    kind of act an audit trail exists for, and it is fire-and-forget.
   *  - the page has to say whose drive it is, or an admin can rename and delete
   *    inside someone else's files believing they are in their own.
   */
  const browsingSomeoneElse = permission === 'owner' && folder.owner_id !== user.id
  if (browsingSomeoneElse) {
    await audit(event, 'admin.browse', 'folder', folder.id, { name: folder.name })
  }

  // Shared-with-me depends on nothing in this batch, so it rides along in the
  // same round trip rather than adding one of its own afterwards.
  const sharedPromise =
    folder.parent_id === null ? listSharedWithMe(event, user, rlsDb) : Promise.resolve([] as any[])

  const [{ data: crumbRows }, folders, files, { data: childSizes }, { data: ownSize }] =
    await Promise.all([
      folder.ancestor_ids.length
        ? db.from('folders').select('id, name').in('id', folder.ancestor_ids)
        : Promise.resolve({ data: [] as any[] }),
      /*
       * Both listings are paged.
       *
       * An unbounded select stops at PostgREST's `db-max-rows` and reports it as
       * an ordinary success, so a folder holding more than a thousand files
       * rendered exactly a thousand of them — while the count beside it, which
       * comes from an aggregate rather than the rows, said the true number. The
       * folder looked like it had lost files it had not lost.
       *
       * `id` breaks ties on `name`: duplicate names are legal across a listing
       * and rows that swap places between pages are rows read twice or skipped.
       */
      pageThrough<any>((from, to) =>
        db
          .from('folders')
          .select('id, name, owner_id, color, created_at, updated_at')
          .eq('parent_id', folderId)
          .is('deleted_at', null)
          .order('name')
          .order('id')
          .range(from, to),
      ),
      pageThrough<any>((from, to) =>
        db
          .from('files')
          .select(
            'id, name, extension, mime_type, size_bytes, status, preview_status, width, height, duration_seconds, owner_id, created_at, updated_at',
          )
          .eq('folder_id', folderId)
          .is('deleted_at', null)
          .order('name')
          .order('id')
          .range(from, to),
      ),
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
        ...folders.map((f: any) => f.owner_id),
        ...files.map((f: any) => f.owner_id),
        // The folder's own owner too, or an empty drive gives a banner with
        // nobody's name on it.
        ...(browsingSomeoneElse ? [folder.owner_id] : []),
      ].filter(Boolean),
    ),
  ]

  const { data: owners } = ownerIds.length
    ? await db.from('profiles').select('id, email, full_name, avatar_url').in('id', ownerIds)
    : { data: [] as any[] }

  /*
   * Which subfolders are already shared, and how.
   *
   * Owner-only: a recipient learning that a folder is shared with others is the
   * same leak the details endpoint withholds. One query for the whole listing
   * rather than one per row.
   */
  const shareInfo = new Map<string, { links: number; people: number }>()
  if (permission === 'owner' && folders.length) {
    const { data: shares } = await db
      .from('folder_shares')
      .select('folder_id, audience')
      .in(
        'folder_id',
        folders.map((f: any) => f.id),
      )
      .is('revoked_at', null)
      .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)

    for (const row of shares ?? []) {
      // `folder_id` is nullable now that a share can target a file instead;
      // those rows are somebody's file link and say nothing about this folder.
      if (!row.folder_id) continue
      const entry = shareInfo.get(row.folder_id) ?? { links: 0, people: 0 }
      if (row.audience === 'public') entry.links++
      else entry.people++
      shareInfo.set(row.folder_id, entry)
    }
  }

  let ownShares = 0
  if (permission === 'owner') {
    const { count } = await db
      .from('folder_shares')
      .select('id', { count: 'exact', head: true })
      .eq('folder_id', folderId)
      .is('revoked_at', null)
    ownShares = count ?? 0
  }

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

  // Surfaced only at the user's own root; descendants are reached by navigating.
  const sharedWithMe = await sharedPromise

  return {
    permission,
    folder: {
      id: folder.id,
      name: folder.name,
      parentId: folder.parent_id,
      sizeBytes: Number(total?.size_bytes ?? 0),
      fileCount: Number(total?.file_count ?? 0),
      // Owner-only, like the per-child counts: a recipient must not learn that
      // other people have access.
      shareCount: permission === 'owner' ? ownShares : null,
      /** Set only when this is not your own drive, to say whose it is. */
      belongsTo: browsingSomeoneElse
        ? {
            id: folder.owner_id,
            email: ownerById.get(folder.owner_id)?.email ?? null,
            name: ownerById.get(folder.owner_id)?.full_name ?? null,
          }
        : null,
    },
    breadcrumbs,
    folders: folders.map((f: any) =>
      withOwner({
        ...f,
        size_bytes: sizeByFolder.get(f.id)?.size ?? 0,
        file_count: sizeByFolder.get(f.id)?.files ?? 0,
        share_links: shareInfo.get(f.id)?.links ?? 0,
        share_people: shareInfo.get(f.id)?.people ?? 0,
      }),
    ),
    files: files.map(withOwner),
    sharedWithMe,
    isRoot: folder.parent_id === null,
    isVirtual: false,
  }
})
