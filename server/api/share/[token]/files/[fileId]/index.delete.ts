/**
 * Removes a file a visitor added through this link.
 *
 * Strictly their own: `visitor_hash` is set only by the share upload handler,
 * so a file that came from the owner's own drive has none and can never match.
 * Without that check an upload link would double as a delete-everything link.
 */
export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token')!
  const fileId = getRouterParam(event, 'fileId')!

  const share = await resolveShare(event, token)
  requireUploadShare(share)

  const file = await assertFileInShare(event, share, fileId)

  const { data: row } = await adminDb(event)
    .from('files')
    .select('visitor_hash, owner_id')
    .eq('id', fileId)
    .single()

  if (!(await isOwnedByVisitor(event, row ?? {}))) {
    // 403 rather than 404: they can see the file in the listing, so pretending
    // it does not exist would only be confusing.
    throw createError({ statusCode: 403, message: 'You can only remove files you added' })
  }

  const { error } = await adminDb(event)
    .from('files')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', fileId)

  if (error) throw mapDbError(error)

  await audit(event, 'share.file.delete', 'file', fileId, { name: file.name, share: share.id })
  return { ok: true }
})
