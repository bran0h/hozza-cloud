import { z } from 'zod'

const Query = z.object({
  q: z.string().trim().min(1).max(128),
  limit: z.coerce.number().int().min(1).max(100).default(40),
})

/**
 * Name search across everything the caller can see.
 *
 * Runs through the RLS client on purpose. "What can this person see?" is
 * already defined once, in the policies — a search endpoint that reimplemented
 * it with its own joins would be a second definition free to drift, and the
 * one place a drift shows up is as somebody else's files in your results.
 */
export default defineEventHandler(async (event) => {
  await requireCloud(event)
  const { q, limit } = parseQuery(event, Query)
  const db = await userDb(event)

  // Escape the LIKE metacharacters, or a name containing % matches everything.
  const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

  const [{ data: folders }, { data: files }] = await Promise.all([
    db
      .from('folders')
      .select('id, name, parent_id, owner_id, created_at, updated_at')
      .ilike('name', pattern)
      .is('deleted_at', null)
      // Nobody searches for their own root, and it is called "My Drive"
      // regardless of what they typed.
      .not('parent_id', 'is', null)
      .order('name')
      .limit(limit),
    db
      .from('files')
      .select(
        'id, name, extension, mime_type, size_bytes, status, preview_status, folder_id, owner_id, created_at, updated_at',
      )
      .ilike('name', pattern)
      .is('deleted_at', null)
      .eq('status', 'ready')
      .order('name')
      .limit(limit),
  ])

  /*
   * Where each hit lives. A list of bare names is close to useless when three
   * folders each hold an "invoice.pdf", and the parent name is the cheapest
   * answer — one batched lookup rather than a join per row.
   */
  const parentIds = [
    ...new Set([
      ...(folders ?? []).map((f: any) => f.parent_id),
      ...(files ?? []).map((f: any) => f.folder_id),
    ]),
  ].filter(Boolean)

  /*
   * Through the RLS client, not the admin one. Someone with a share on a
   * subfolder can see the subfolder but must not learn the name of the folder
   * above it — the same rule the listing breadcrumbs follow. An unreadable
   * parent simply comes back missing, and the hit shows no location.
   */
  const { data: parents } = parentIds.length
    ? await db.from('folders').select('id, name').in('id', parentIds)
    : { data: [] as any[] }

  const parentName = new Map((parents ?? []).map((p: any) => [p.id, p.name]))

  return {
    query: q,
    folders: (folders ?? []).map((f: any) => ({ ...f, in: parentName.get(f.parent_id) ?? null })),
    files: (files ?? []).map((f: any) => ({ ...f, in: parentName.get(f.folder_id) ?? null })),
    /** So the UI can say "showing the first 40" rather than implying that is all. */
    truncated: (folders ?? []).length >= limit || (files ?? []).length >= limit,
  }
})
