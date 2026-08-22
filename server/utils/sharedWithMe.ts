import type { H3Event } from 'h3'
import type { CurrentUser } from './auth'

/**
 * Top-level folders shared with this user by email.
 *
 * Only the folders shared directly are listed — descendants are reached by
 * navigating into them, and listing the whole subtree here would bury the
 * entry points.
 */
export async function listSharedWithMe(
  event: H3Event,
  user: CurrentUser,
  rlsDb: Awaited<ReturnType<typeof userDb>>,
): Promise<any[]> {
  if (!user.email) return []

  const db = adminDb(event)
  const { data: shares } = await db
    .from('folder_shares')
    .select(
      'folder_id, permission, folders!inner(id, name, owner_id, deleted_at, created_at, updated_at)',
    )
    .eq('audience', 'email')
    .eq('email', user.email)
    .is('revoked_at', null)
    .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)

  const seen = new Set<string>()
  let out: any[] = []
  for (const row of shares ?? []) {
    const f: any = (row as any).folders
    // A folder you already own is not "shared with you".
    if (!f || f.deleted_at || f.owner_id === user.id || seen.has(f.id)) continue
    seen.add(f.id)
    out.push({
      id: f.id,
      name: f.name,
      permission: (row as any).permission,
      owner_id: f.owner_id,
      created_at: f.created_at,
      updated_at: f.updated_at,
      size_bytes: 0,
      file_count: 0,
    })
  }

  if (!out.length) return out

  const [{ data: owners }, sizes] = await Promise.all([
    db
      .from('profiles')
      .select('id, email, full_name, avatar_url')
      .in(
        'id',
        out.map((f) => f.owner_id),
      ),
    Promise.all(out.map((f) => rlsDb.rpc('folder_size', { p_folder_id: f.id }))),
  ])

  const ownerById = new Map((owners ?? []).map((o: any) => [o.id, o]))
  out = out.map((f, i) => {
    const row = (sizes[i]?.data as any)?.[0]
    return {
      ...f,
      owner: ownerById.get(f.owner_id) ?? null,
      size_bytes: Number(row?.size_bytes ?? 0),
      file_count: Number(row?.file_count ?? 0),
    }
  })

  return out
}
