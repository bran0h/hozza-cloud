/**
 * Landing endpoint for /s/:token.
 *
 * Answers for either shape of share: a folder listing, or the one file the link
 * points at. `kind` tells the page which it got — the alternative was two routes
 * and the client guessing which to call before it knows what the token is.
 */
export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token')!
  const share = await resolveShare(event, token)

  if (share.kind === 'file') {
    requireFileShare(share)

    const { data: file } = await adminDb(event)
      .from('files')
      .select(
        'id, name, extension, mime_type, size_bytes, status, preview_status, width, height, duration_seconds, created_at, updated_at',
      )
      .eq('id', share.fileId)
      .eq('status', 'ready')
      .is('deleted_at', null)
      .maybeSingle()

    // resolveShare already checked this; if it is gone between the two reads,
    // the link is dead rather than broken.
    if (!file) throw createError({ statusCode: 404, message: 'Link not found' })

    /*
     * Deliberately no folder, no breadcrumbs and no owner: a file link says
     * nothing about where the file lives or who has it. That is the whole
     * difference between sharing a file and sharing its folder.
     */
    return {
      kind: 'file' as const,
      file,
      permission: 'read' as const,
      share: { permission: share.permission, expiresAt: share.expiresAt },
    }
  }

  requireFolderShare(share)
  return { kind: 'folder' as const, ...(await listShareFolder(event, share, share.folderId)) }
})
