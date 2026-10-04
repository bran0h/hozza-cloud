import { z } from 'zod'

const Body = z.object({
  uploadId: z.string().min(1).max(512),
  parts: z
    .array(
      z.object({
        partNumber: z.number().int().min(1).max(10_000),
        /** R2 returns it quoted; either form is accepted and normalised. */
        etag: z.string().min(1).max(256),
      }),
    )
    .min(1)
    .max(10_000),
})

/**
 * Reassembles a multipart upload into one object.
 *
 * Separate from `/complete`: this is the storage-level step that turns parts
 * into an object, and only once it succeeds does the usual complete handler
 * HEAD the result and mark the row ready. Collapsing the two would mean a row
 * flipped to `ready` on the strength of the client's word about the parts.
 */
export default defineEventHandler(async (event) => {
  const user = await requireCloud(event)
  const fileId = getRouterParam(event, 'id')!
  const body = await parseBody(event, Body)

  const db = adminDb(event)
  const { data: file } = await db
    .from('files')
    .select('id, folder_id, owner_id, status')
    .eq('id', fileId)
    .is('deleted_at', null)
    .single()

  if (!file) throw createError({ statusCode: 404, message: 'File not found' })

  // Only whoever reserved the row, and only while it is still pending: a
  // completed file must not be reassembled from parts supplied later.
  if (file.owner_id !== user.id) throw createError({ statusCode: 403, message: 'Not allowed' })
  if (file.status !== 'pending') {
    throw createError({ statusCode: 409, message: 'This upload is no longer pending' })
  }
  await requireFolderWrite(event, file.folder_id)

  try {
    await completeMultipartUpload(
      keyFor.original(fileId),
      body.uploadId,
      // Quotes are part of the ETag as S3 reports it, but a client that strips
      // them is common enough to be worth tolerating.
      body.parts.map((p) => ({
        partNumber: p.partNumber,
        etag: p.etag.startsWith('"') ? p.etag : `"${p.etag}"`,
      })),
    )
  } catch (err: any) {
    /*
     * A failed assembly leaves the parts behind and billable, so give them up
     * before reporting the failure. The lifecycle rule is only a backstop.
     */
    await abortMultipartUpload(keyFor.original(fileId), body.uploadId)
    throw createError({
      statusCode: 502,
      message: err?.message ?? 'Storage could not assemble the upload',
    })
  }

  return { ok: true }
})
