/**
 * The public-link counterpart of /api/folders/:id/access — same contract, same
 * reason: a link can be revoked or expire while someone has the page open.
 *
 * `folderId` narrows the probe to the subfolder actually on screen, which may
 * have been trashed even though the link itself is still live.
 */
export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token')!
  const { folderId } = getQuery(event) as { folderId?: string }

  try {
    const share = await resolveShare(event, token)
    if (folderId) await assertFolderInShare(event, share, folderId)
    return { ok: true, permission: share.permission }
  } catch (err: any) {
    const status = err?.statusCode ?? 500

    /*
     * 401 is "prove who you are again" (the password session lapsed), not "you
     * have been removed" — the page has its own prompt for that. Anything the
     * server could not answer at all is likewise not evidence of revocation.
     */
    if (status === 401 || status >= 500) return { ok: true, permission: null }
    return { ok: false, permission: null }
  }
})
