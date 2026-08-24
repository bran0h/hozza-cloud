import { z } from 'zod'

const Body = z.object({
  width: z.number().int().positive().max(100_000).nullish(),
  height: z.number().int().positive().max(100_000).nullish(),
  durationSeconds: z.number().nonnegative().max(86_400).nullish(),
  checksum: z.string().trim().max(128).nullish(),
  /** When the photograph was taken, read from its EXIF by the client. */
  takenAt: z.string().datetime().nullish(),
  hasPreview: z.boolean().default(false),
})

/**
 * Step 3: flip the reserved row to `ready`.
 *
 * The client is not trusted to say the upload succeeded — we HEAD the object in
 * R2 and compare its size to what was reserved. Without that check a client
 * could mark a file ready that it never uploaded, or reserve 1 MB of quota and
 * store far more.
 */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const fileId = getRouterParam(event, 'id')!
  const body = await parseBody(event, Body)

  const db = adminDb(event)
  const { data: file } = await db
    .from('files')
    .select('id, folder_id, owner_id, size_bytes, mime_type, status, preview_status')
    .eq('id', fileId)
    .is('deleted_at', null)
    .single()

  if (!file) throw createError({ statusCode: 404, message: 'File not found' })
  if (file.owner_id !== user.id) throw createError({ statusCode: 403, message: 'Not your upload' })
  await requireFolderWrite(event, file.folder_id)

  const head = await headObject(keyFor.original(fileId))
  if (!head) {
    await db.from('files').update({ status: 'failed' }).eq('id', fileId)
    throw createError({ statusCode: 409, message: 'No uploaded object found for this file' })
  }
  if (head.size !== Number(file.size_bytes)) {
    await db.from('files').update({ status: 'failed' }).eq('id', fileId)
    throw createError({
      statusCode: 409,
      message: `Uploaded size (${head.size}) does not match the reserved size (${file.size_bytes})`,
    })
  }

  // A thumbnail is best-effort — a video codec the browser cannot decode must
  // not fail the upload, it just falls back to the file-type icon.
  const previewStatus =
    file.preview_status === 'none' ? 'none' : body.hasPreview ? 'ready' : 'unsupported'

  /*
   * The browser could not make a thumbnail, but this might be a format the
   * server can read — a phone's HEIC or a scanned TIFF, which otherwise sat in
   * the grid as a generic icon forever.
   *
   * It has to happen before the response: a serverless invocation is killed the
   * moment it replies, so "after responding" is not a thing that exists here.
   * Bounded by SERVER_PREVIEW_MAX_BYTES, and its own failure is swallowed —
   * an upload that already succeeded must not be reported as failed because a
   * decoration could not be made.
   */
  let serverPreview: 'ready' | null = null
  if (
    previewStatus === 'unsupported' &&
    canServerPreview(file.mime_type, Number(file.size_bytes))
  ) {
    const result = await generateServerPreview(event, {
      id: fileId,
      mime_type: file.mime_type,
      size_bytes: file.size_bytes,
    })
    serverPreview = result.ok ? 'ready' : null
  }

  const { data: updated, error } = await db
    .from('files')
    .update({
      status: 'ready',
      width: body.width ?? null,
      height: body.height ?? null,
      duration_seconds: body.durationSeconds ?? null,
      /*
       * Storage's own ETag, in preference to anything the client claims: it is
       * computed over the bytes that actually landed, which is the only version
       * worth recording. `body.checksum` remains accepted so an older client
       * does not start failing.
       */
      checksum: head.etag ?? body.checksum ?? null,
      // generateServerPreview already stamped the row when it succeeded; this
      // keeps the response honest about what the file now has.
      preview_status: serverPreview ?? previewStatus,
      // Null stays null: the timeline falls back to created_at, and the nightly
      // backfill picks up whatever the browser could not read.
      taken_at: body.takenAt ?? null,
      preview_updated_at: body.hasPreview ? new Date().toISOString() : null,
    })
    .eq('id', fileId)
    /*
     * The whole row, not just what changed: the client splices this straight
     * into the listing it already has, so a finished upload appears without
     * refetching the folder. Anything missing here would render as a blank cell.
     */
    .select(
      'id, name, extension, mime_type, size_bytes, status, preview_status, width, height, duration_seconds, folder_id, owner_id, created_at, updated_at',
    )
    .single()

  if (error) throw createError({ statusCode: 500, message: error.message })
  return updated
})
