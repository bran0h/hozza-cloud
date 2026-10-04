import { z } from 'zod'

/**
 * Zips an arbitrary selection: files, folders, or a mix.
 *
 * A GET with the ids in the query string, which needs explaining. The download
 * has to be a navigation — pulling an archive through `fetch` means holding all
 * of it in memory before anything can be saved, which defeats streaming it. And
 * a navigation cannot carry a POST body.
 *
 * That leaves the ids in the URL, so the count is capped: 100 uuids is roughly
 * 3.7 KB, comfortably inside the 8 KB request line most servers allow. Beyond
 * that the honest answer is to zip the containing folder instead, which has no
 * such limit — /api/folders/:id/zip walks the tree server-side from one id.
 */
const MAX_SELECTION = 100

const Query = z.object({
  files: z.string().max(4_000).optional(),
  folders: z.string().max(4_000).optional(),
})

const idList = (raw?: string) =>
  (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^[0-9a-f-]{36}$/i.test(s))

export default defineEventHandler(async (event) => {
  await requireCloud(event)
  const q = parseQuery(event, Query)

  const fileIds = idList(q.files)
  const folderIds = idList(q.folders)

  if (!fileIds.length && !folderIds.length) {
    throw createError({ statusCode: 400, message: 'Nothing selected to download' })
  }
  if (fileIds.length + folderIds.length > MAX_SELECTION) {
    throw createError({
      statusCode: 413,
      message: `Too many items to zip at once. Select up to ${MAX_SELECTION}, or download the whole folder instead.`,
    })
  }

  const db = adminDb(event)
  const entries: ZipEntry[] = []
  let bytes = 0

  // ── loose files ───────────────────────────────────────────────────────────
  if (fileIds.length) {
    const { data: files } = await db
      .from('files')
      .select('id, name, mime_type, size_bytes, folder_id')
      .in('id', fileIds)
      .eq('status', 'ready')
      .is('deleted_at', null)

    /*
     * One permission check per distinct folder rather than per file: a selection
     * is almost always within one folder, and `requireFolderRead` is an RPC.
     */
    const checked = new Set<string>()
    for (const file of files ?? []) {
      if (!checked.has(file.folder_id)) {
        await requireFolderRead(event, file.folder_id)
        checked.add(file.folder_id)
      }
      bytes += Number(file.size_bytes)
      entries.push({
        id: file.id,
        name: file.name,
        mimeType: file.mime_type,
        // At the root of the archive: the selection is the structure here.
        path: file.name,
      })
    }
  }

  // ── selected folders, with their trees ────────────────────────────────────
  for (const folderId of folderIds) {
    await requireFolderRead(event, folderId)
    const sub = await collectFolderEntries(event, folderId)
    bytes += sub.bytes

    // Nested under the folder's own name, so a mixed selection opens with the
    // shape it had on screen.
    for (const entry of sub.entries) {
      entries.push({ ...entry, path: `${sub.rootName}/${entry.path}` })
    }
  }

  assertZipIsReasonable(entries, bytes)

  /*
   * Names that collide across a selection — the same file name in two folders,
   * or two selected folders each holding `notes.txt` at their root — would
   * silently overwrite inside the archive. Numbering keeps every one of them.
   */
  const used = new Set<string>()
  for (const entry of entries) {
    if (!used.has(entry.path)) {
      used.add(entry.path)
      continue
    }
    const dot = entry.path.lastIndexOf('.')
    const stem = dot > 0 ? entry.path.slice(0, dot) : entry.path
    const ext = dot > 0 ? entry.path.slice(dot) : ''
    let n = 2
    while (used.has(`${stem} (${n})${ext}`)) n++
    entry.path = `${stem} (${n})${ext}`
    used.add(entry.path)
  }

  // One folder, or one file, is named after itself; a mix is a "selection".
  const single = folderIds.length === 1 && !fileIds.length
  const name = single ? entries[0]!.path.split('/')[0]! : 'Selection'

  await audit(event, 'selection.zip', 'batch', undefined, {
    files: fileIds.length,
    folders: folderIds.length,
    entries: entries.length,
    bytes,
  })

  return streamZip(event, entries, `${name}.zip`)
})
