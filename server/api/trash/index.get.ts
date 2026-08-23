/**
 * Everything the caller has soft-deleted, newest first.
 *
 * Scoped to items they own rather than everything they can see: restoring
 * somebody else's file into their folder is not a decision to hand out, and a
 * shared folder's owner is the one who should be undoing deletions in it.
 */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const db = adminDb(event)

  const days = await getSetting(event, 'trash_retention_days')

  const [{ data: folders }, { data: files }] = await Promise.all([
    db
      .from('folders')
      .select('id, name, parent_id, deleted_at, created_at, updated_at')
      .eq('owner_id', user.id)
      .not('deleted_at', 'is', null)
      .order('deleted_at', { ascending: false })
      .limit(500),
    db
      .from('files')
      .select(
        'id, name, extension, mime_type, size_bytes, folder_id, deleted_at, created_at, updated_at',
      )
      .eq('owner_id', user.id)
      .not('deleted_at', 'is', null)
      .order('deleted_at', { ascending: false })
      .limit(500),
  ])

  const expiresAt = (deletedAt: string) =>
    new Date(new Date(deletedAt).getTime() + Number(days) * 86_400_000).toISOString()

  return {
    retentionDays: Number(days),
    folders: (folders ?? []).map((f) => ({ ...f, expires_at: expiresAt(f.deleted_at!) })),
    files: (files ?? []).map((f) => ({ ...f, expires_at: expiresAt(f.deleted_at!) })),
  }
})
