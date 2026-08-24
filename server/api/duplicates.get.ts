/**
 * Files you have more than one copy of.
 *
 * Free, now that `checksum` holds the ETag storage computed over the bytes that
 * landed: identical content has an identical checksum, so this is a group-by
 * rather than a feature — no hashing, no client work, no new column.
 *
 * Scoped to the caller's own files. Someone else's copies of the same photo are
 * their business, and grouping across accounts would tell each of them what the
 * other has.
 */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const db = adminDb(event)

  const { data: files, error } = await db
    .from('files')
    .select('id, name, extension, mime_type, size_bytes, checksum, folder_id, created_at')
    .eq('owner_id', user.id)
    .eq('status', 'ready')
    .is('deleted_at', null)
    .not('checksum', 'is', null)
    .order('created_at')

  if (error) throw createError({ statusCode: 500, message: error.message })

  /*
   * Grouped on checksum *and* size.
   *
   * A multipart ETag is `<hash>-<partCount>` rather than a hash of the content,
   * so two different files uploaded in the same number of parts could in
   * principle collide. Size makes that vanishingly unlikely, and costs nothing.
   */
  const groups = new Map<string, typeof files>()
  for (const file of files ?? []) {
    const key = `${file.checksum}:${file.size_bytes}`
    const bucket = groups.get(key) ?? []
    bucket.push(file)
    groups.set(key, bucket)
  }

  const duplicated = [...groups.values()].filter((g) => g.length > 1)

  // Where each copy lives, so a group can be acted on without opening each one.
  const folderIds = [...new Set(duplicated.flat().map((f: any) => f.folder_id))]
  const { data: folders } = folderIds.length
    ? await db.from('folders').select('id, name').in('id', folderIds)
    : { data: [] as any[] }

  const folderName = new Map((folders ?? []).map((f: any) => [f.id, f.name]))

  return {
    groups: duplicated
      .map((copies) => ({
        checksum: copies[0]!.checksum,
        sizeBytes: Number(copies[0]!.size_bytes),
        /** What keeping only one copy would free. */
        reclaimableBytes: Number(copies[0]!.size_bytes) * (copies.length - 1),
        copies: copies.map((f: any) => ({
          ...f,
          size_bytes: Number(f.size_bytes),
          in: folderName.get(f.folder_id) ?? null,
        })),
      }))
      // Biggest saving first: that is the order anyone reading this cares about.
      .sort((a, b) => b.reclaimableBytes - a.reclaimableBytes),
    reclaimableBytes: duplicated.reduce(
      (sum, g) => sum + Number(g[0]!.size_bytes) * (g.length - 1),
      0,
    ),
  }
})
