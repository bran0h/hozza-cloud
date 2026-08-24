import { z } from 'zod'

const Body = z.object({
  width: z.number().int().positive().max(100_000).nullish(),
  height: z.number().int().positive().max(100_000).nullish(),
  durationSeconds: z.number().nonnegative().max(86_400).nullish(),
  hasPreview: z.boolean().default(false),
})

export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token')!
  const fileId = getRouterParam(event, 'fileId')!
  const share = await resolveShare(event, token)
  requireUploadShare(share)
  // The other half of an upload, so it carries the same requirement: writing
  // through a link needs an account.
  await requireUser(event)

  const file = await assertFileInShare(event, share, fileId)
  const body = await parseBody(event, Body)

  // Same verification as the signed-in path: the client does not get to assert
  // that an upload happened.
  const head = await headObject(keyFor.original(fileId))
  const db = adminDb(event)

  if (!head || head.size !== Number(file.size_bytes)) {
    await db.from('files').update({ status: 'failed' }).eq('id', fileId)
    throw createError({ statusCode: 409, message: 'Uploaded object is missing or the wrong size' })
  }

  const { data, error } = await db
    .from('files')
    .update({
      status: 'ready',
      width: body.width ?? null,
      height: body.height ?? null,
      duration_seconds: body.durationSeconds ?? null,
      preview_status: body.hasPreview ? 'ready' : 'unsupported',
      preview_updated_at: body.hasPreview ? new Date().toISOString() : null,
    })
    .eq('id', fileId)
    // The full row, so the share view can splice a finished upload into the
    // listing it already has instead of refetching the folder.
    .select(
      'id, name, extension, mime_type, size_bytes, status, preview_status, width, height, duration_seconds, folder_id, owner_id, created_at, updated_at',
    )
    .single()

  if (error) throw mapDbError(error)
  return data
})
