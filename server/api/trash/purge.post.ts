import { z } from 'zod'

const Body = z.object({
  folderIds: z.array(z.string().uuid()).max(500).default([]),
  fileIds: z.array(z.string().uuid()).max(500).default([]),
  /** Empty the whole trash rather than naming each item. */
  all: z.boolean().default(false),
})

/**
 * Deletes items from the trash for good, R2 objects included.
 *
 * Restricted to rows that are already soft-deleted **and** owned by the caller,
 * and the keys handed to R2 are derived from exactly those ids. There is no
 * path here that can reach an object belonging to anyone else.
 */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const body = await parseBody(event, Body)

  if (!body.all && !body.folderIds.length && !body.fileIds.length) {
    throw createError({ statusCode: 400, message: 'Nothing to delete' })
  }

  const db = adminDb(event)

  let query = db.from('files').select('id').eq('owner_id', user.id).not('deleted_at', 'is', null)
  if (!body.all) query = query.in('id', body.fileIds)

  const { data: files, error } = await query.limit(500)
  if (error) throw mapDbError(error)

  const ids = (files ?? []).map((f) => f.id)
  let objectsDeleted = 0

  for (const id of ids) {
    for (const key of [keyFor.original(id), keyFor.thumb(id)]) {
      try {
        await deleteObject(key)
        objectsDeleted++
      } catch (err: any) {
        // Already gone is the intended end state.
        if (err?.$metadata?.httpStatusCode !== 404 && err?.name !== 'NotFound') {
          console.warn('[trash] could not remove', key, err?.message)
        }
      }
    }
  }

  if (ids.length) await db.from('files').delete().in('id', ids)

  let folderQuery = db
    .from('folders')
    .select('id')
    .eq('owner_id', user.id)
    .not('deleted_at', 'is', null)
  if (!body.all) folderQuery = folderQuery.in('id', body.folderIds)

  const { data: folders } = await folderQuery.limit(500)
  const folderIds = (folders ?? []).map((f) => f.id)
  if (folderIds.length) await db.from('folders').delete().in('id', folderIds)

  await audit(event, 'trash.purge', 'batch', undefined, {
    files: ids.length,
    folders: folderIds.length,
    objectsDeleted,
    all: body.all,
  })

  return { deletedFiles: ids.length, deletedFolders: folderIds.length, objectsDeleted }
})
