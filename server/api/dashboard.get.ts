/**
 * Everything the landing page needs, in one request.
 *
 * Four separate endpoints would mean four round trips before anything is on
 * screen, on the one page whose whole job is to be immediately useful.
 *
 * Reads go through the RLS client wherever they touch other people's data, so
 * "what can this person see" stays defined once, in the policies.
 */
export default defineEventHandler(async (event) => {
  const user = await requireCloud(event)
  const db = adminDb(event)
  const rls = await userDb(event)

  const [
    { data: profile },
    usage,
    { data: root },
    { data: recent },
    shared,
    { count: trashedFiles },
    { count: trashedFolders },
  ] = await Promise.all([
    db.from('profiles').select('role').eq('id', user.id).maybeSingle(),
    usageFor(event, user.id),
    db
      .from('folders')
      .select('id')
      .eq('owner_id', user.id)
      .is('parent_id', null)
      .is('deleted_at', null)
      .maybeSingle(),
    /*
     * Your own files only.
     *
     * Through RLS this also returned whatever anybody else had recently touched
     * in a folder shared with you — somebody else's activity feed. "Recent"
     * here means what you added.
     */
    db
      .from('files')
      .select(
        'id, name, extension, mime_type, size_bytes, status, preview_status, folder_id, owner_id, created_at, updated_at',
      )
      .eq('owner_id', user.id)
      .eq('status', 'ready')
      .is('deleted_at', null)
      .order('updated_at', { ascending: false })
      .limit(12),
    listSharedWithMe(event, user, rls),
    /*
     * What is actually in the trash — not what is queued for permanent deletion.
     *
     * The trash tile is the other place a deferred delete would show through: a
     * trash somebody emptied a minute ago should read as empty, whether or not
     * the drain has caught up.
     */
    db
      .from('files')
      .select('id', { count: 'exact', head: true })
      .eq('owner_id', user.id)
      .not('deleted_at', 'is', null)
      .is('purge_requested_at', null),
    db
      .from('folders')
      .select('id', { count: 'exact', head: true })
      .eq('owner_id', user.id)
      .not('deleted_at', 'is', null)
      .is('purge_requested_at', null),
  ])

  /*
   * Where each recent file lives. Through RLS as well: someone with a share on
   * a subfolder must not learn the name of the folder above it (§8.5).
   */
  const parentIds = [...new Set((recent ?? []).map((f: any) => f.folder_id))].filter(Boolean)
  const { data: parents } = parentIds.length
    ? await rls.from('folders').select('id, name').in('id', parentIds)
    : { data: [] as any[] }

  const parentName = new Map((parents ?? []).map((p: any) => [p.id, p.name]))

  /*
   * How many sets of identical files exist. Counted here rather than fetched
   * separately because the dashboard's whole purpose is one round trip — and a
   * count is all a tile needs.
   */
  const checksums = await pageThrough<{ checksum: string; size_bytes: number | string }>(
    // Paged for the same reason the duplicates page is: an unbounded select
    // stops at PostgREST's row cap without saying so, and the tile would have
    // quietly reported the count for the oldest thousand files only.
    (from, to) =>
      db
        .from('files')
        .select('checksum, size_bytes')
        .eq('owner_id', user.id)
        .eq('status', 'ready')
        .is('deleted_at', null)
        .not('checksum', 'is', null)
        .order('id')
        .range(from, to),
  )

  const seen = new Map<string, number>()
  for (const f of checksums) {
    const key = `${f.checksum}:${f.size_bytes}`
    seen.set(key, (seen.get(key) ?? 0) + 1)
  }
  const duplicateSets = [...seen.values()].filter((n) => n > 1).length

  return {
    duplicateSets,
    // Not `profile.used_bytes`: queued deletions have already been taken off, so
    // an emptied trash reads as emptied here too.
    storage: { usedBytes: usage.usedBytes, quotaBytes: usage.quotaBytes },
    // Null for an account with no drive of its own — every non-admin (§5.5).
    driveRootId: root?.id ?? null,
    isAdmin: profile?.role === 'admin',
    recent: (recent ?? []).map((f: any) => ({ ...f, in: parentName.get(f.folder_id) ?? null })),
    sharedWithMe: shared,
    trashCount: (trashedFiles ?? 0) + (trashedFolders ?? 0),
  }
})
