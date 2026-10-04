/**
 * Downloads a folder and everything under it as one zip.
 *
 * A GET rather than a POST, and per folder rather than per selection, because
 * the browser has to navigate to it for the download to happen — a POST would
 * mean building the archive in JavaScript memory first, which defeats the
 * streaming entirely. A folder id keeps the URL short whatever it contains.
 */
export default defineEventHandler(async (event) => {
  await requireCloud(event)
  const folderId = getRouterParam(event, 'id')!

  // Read is enough: this takes copies, it changes nothing.
  await requireFolderRead(event, folderId)

  const { entries, bytes, rootName } = await collectFolderEntries(event, folderId)
  assertZipIsReasonable(entries, bytes)

  await audit(event, 'folder.zip', 'folder', folderId, { files: entries.length, bytes })

  return streamZip(event, entries, `${rootName}.zip`)
})
