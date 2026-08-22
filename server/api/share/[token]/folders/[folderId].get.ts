/** Navigating within a share. The folder must be inside the shared subtree. */
export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token')!
  const folderId = getRouterParam(event, 'folderId')!
  const share = await resolveShare(event, token)
  await assertFolderInShare(event, share, folderId)
  return listShareFolder(event, share, folderId)
})
