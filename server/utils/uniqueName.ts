/**
 * `report.pdf` → `report (2).pdf`, matching the unique index on
 * (folder_id, lower(name)) so an upload never fails on a name collision.
 *
 * Shared by the signed-in and public-share upload paths.
 */
export async function uniqueNameInFolder(
  db: any,
  folderId: string,
  wanted: string,
): Promise<string> {
  const { data } = await db
    .from('files')
    .select('name')
    .eq('folder_id', folderId)
    .is('deleted_at', null)
  const taken = new Set<string>((data ?? []).map((r: any) => r.name.toLowerCase()))
  if (!taken.has(wanted.toLowerCase())) return wanted

  const dot = wanted.lastIndexOf('.')
  const stem = dot > 0 ? wanted.slice(0, dot) : wanted
  const ext = dot > 0 ? wanted.slice(dot) : ''
  for (let i = 2; i < 1000; i++) {
    const candidate = `${stem} (${i})${ext}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
  return `${stem} (${Date.now()})${ext}`
}
