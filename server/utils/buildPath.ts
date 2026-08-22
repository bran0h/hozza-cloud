/**
 * Human-readable path for the details modal, e.g. `My Drive / Photos / 2026`.
 *
 * `in()` does not preserve order, so the chain is re-sorted by `ancestor_ids`.
 * Segments the caller cannot see are simply absent — someone with a share on a
 * subfolder must not learn the names of folders above it.
 */
export async function buildPath(
  db: any,
  folder: { id: string; name: string; ancestor_ids: string[] } | null,
): Promise<string[]> {
  if (!folder) return []
  if (!folder.ancestor_ids.length) return [folder.name]

  const { data } = await db.from('folders').select('id, name').in('id', folder.ancestor_ids)
  const byId = new Map((data ?? []).map((r: any) => [r.id, r.name as string]))

  return [
    ...(folder.ancestor_ids.map((id: string) => byId.get(id)).filter(Boolean) as string[]),
    folder.name,
  ]
}
