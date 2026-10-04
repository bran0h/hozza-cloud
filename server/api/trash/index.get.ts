/**
 * Everything the caller has soft-deleted, newest first.
 *
 * Scoped to items they own rather than everything they can see: restoring
 * somebody else's file into their folder is not a decision to hand out, and a
 * shared folder's owner is the one who should be undoing deletions in it.
 */
export default defineEventHandler(async (event) => {
  const user = await requireCloud(event)
  const db = adminDb(event)

  const days = await getSetting(event, 'trash_retention_days')

  /*
   * Anything already queued for permanent deletion is not shown.
   *
   * Emptying the trash stamps the rows and returns; the deleting itself is
   * drained in batches afterwards. Listing them in the meantime would show
   * items that are certainly going, offer to restore them, and make an emptied
   * trash look like it had not worked.
   */
  const [{ data: folders }, { data: files }, { count: queuedFiles }, { count: queuedFolders }] =
    await Promise.all([
      db
        .from('folders')
        .select('id, name, parent_id, deleted_at, created_at, updated_at')
        .eq('owner_id', user.id)
        .not('deleted_at', 'is', null)
        .is('purge_requested_at', null)
        .order('deleted_at', { ascending: false })
        .limit(500),
      db
        .from('files')
        .select(
          'id, name, extension, mime_type, size_bytes, folder_id, deleted_at, created_at, updated_at',
        )
        .eq('owner_id', user.id)
        .not('deleted_at', 'is', null)
        .is('purge_requested_at', null)
        .order('deleted_at', { ascending: false })
        .limit(500),
      db
        .from('files')
        .select('id', { count: 'exact', head: true })
        .eq('owner_id', user.id)
        .not('purge_requested_at', 'is', null),
      db
        .from('folders')
        .select('id', { count: 'exact', head: true })
        .eq('owner_id', user.id)
        .not('purge_requested_at', 'is', null),
    ])

  const expiresAt = (deletedAt: string) =>
    new Date(new Date(deletedAt).getTime() + Number(days) * 86_400_000).toISOString()

  return {
    retentionDays: Number(days),
    /**
     * Still being deleted in the background. Worth saying out loud: the space
     * they hold comes back as the queue drains, not when the button was pressed.
     */
    pendingPurge: (queuedFiles ?? 0) + (queuedFolders ?? 0),
    folders: (folders ?? []).map((f) => ({ ...f, expires_at: expiresAt(f.deleted_at!) })),
    files: (files ?? []).map((f) => ({ ...f, expires_at: expiresAt(f.deleted_at!) })),
  }
})
