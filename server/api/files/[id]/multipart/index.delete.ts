import { z } from 'zod'

const Query = z.object({ uploadId: z.string().min(1).max(512) })

/**
 * Abandons a multipart upload.
 *
 * A cancelled 4 GB upload keeps paying for whatever parts landed until someone
 * says otherwise — the bucket lifecycle rule (§6.4) collects the ones we never
 * hear about, which is a day of storage rather than none.
 */
export default defineEventHandler(async (event) => {
  const user = await requireCloud(event)
  const fileId = getRouterParam(event, 'id')!
  const { uploadId } = parseQuery(event, Query)

  const { data: file } = await adminDb(event)
    .from('files')
    .select('id, owner_id, status')
    .eq('id', fileId)
    .single()

  if (!file) throw createError({ statusCode: 404, message: 'File not found' })
  if (file.owner_id !== user.id) throw createError({ statusCode: 403, message: 'Not allowed' })

  await abortMultipartUpload(keyFor.original(fileId), uploadId)
  return { ok: true }
})
