/**
 * The same folder-as-zip download, for a share link.
 *
 * Anonymous, like every other read through a link: the whole point of a public
 * link is that the recipient needs no account. `assertFolderInShare` keeps it
 * to the shared subtree, so a token cannot be pointed at a folder elsewhere in
 * the owner's drive.
 */
export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token')!
  const folderId = getRouterParam(event, 'folderId')!

  const share = await resolveShare(event, token)
  await assertFolderInShare(event, share, folderId)

  const { entries, bytes, rootName } = await collectFolderEntries(event, folderId)
  assertZipIsReasonable(entries, bytes)

  await audit(event, 'share.folder.zip', 'folder', folderId, {
    share: share.id,
    files: entries.length,
    bytes,
  })

  return streamZip(event, entries, `${rootName}.zip`)
})
