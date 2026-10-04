/** Every account, with what it is using. The admin panel's Users tab. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)

  const db = adminDb(event)
  const [{ data: profiles }, { data: roots }] = await Promise.all([
    db
      .from('profiles')
      .select('id, email, full_name, avatar_url, roles, quota_bytes, used_bytes, created_at')
      .order('created_at'),
    /*
     * Each account's root folder, so the panel can offer a way into it.
     * `folder_permission()` already resolves an admin to 'owner' on any folder,
     * so browsing needs no new privilege — only the id, which is otherwise
     * undiscoverable from the outside.
     */
    db.from('folders').select('id, owner_id').is('parent_id', null).is('deleted_at', null),
  ])

  const rootByOwner = new Map((roots ?? []).map((f) => [f.owner_id, f.id]))

  return {
    users: (profiles ?? []).map((p: any) => ({
      ...p,
      quota_bytes: Number(p.quota_bytes),
      used_bytes: Number(p.used_bytes),
      // Null for accounts with no drive of their own — every non-admin, since
      // only admins get a personal root (§5.5).
      root_folder_id: rootByOwner.get(p.id) ?? null,
    })),
  }
})
