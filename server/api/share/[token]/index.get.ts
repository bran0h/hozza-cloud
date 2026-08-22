/** Landing endpoint for /s/:token — resolves the share and lists its root. */
export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token')!
  const share = await resolveShare(event, token)
  return listShareFolder(event, share, share.folderId)
})
