import type { H3Event } from 'h3'

/**
 * Whoever may manage a share.
 *
 * The mirror of the `can_manage_share` SQL function, for the routes that run
 * with the service role and so get no help from RLS. A share targets either a
 * folder or a file, and a file's manager is the owner of the folder it sits in —
 * the same person who could share that folder.
 *
 * Throws a 404 rather than a 403: whether a given share id exists is not
 * something to confirm to someone who cannot manage it.
 */
export async function assertCanManageShare(
  event: H3Event,
  share: { folder_id: string | null; file_id: string | null },
): Promise<void> {
  const notFound = () => createError({ statusCode: 404, message: 'Share not found' })

  if (share.folder_id) {
    if ((await folderPermission(event, share.folder_id)) !== 'owner') throw notFound()
    return
  }

  if (!share.file_id) throw notFound()

  const { data: file } = await adminDb(event)
    .from('files')
    .select('folder_id')
    .eq('id', share.file_id)
    .is('deleted_at', null)
    .maybeSingle()

  if (!file) throw notFound()
  if ((await folderPermission(event, file.folder_id)) !== 'owner') throw notFound()
}
