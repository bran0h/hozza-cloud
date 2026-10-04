import { z } from 'zod'
import { FOLDER_COLOR_KEYS, type FolderColor, MAX_FILE_NAME_LENGTH } from '~~/shared/constants'

const Body = z.object({
  parentId: z.string().uuid(),
  name: z.string().trim().min(1).max(MAX_FILE_NAME_LENGTH),
  // A palette key, never a hex value — the column carries a check constraint
  // that agrees with this list.
  color: z.enum(FOLDER_COLOR_KEYS as [FolderColor, ...FolderColor[]]).nullish(),
})

export default defineEventHandler(async (event) => {
  const user = await requireCloud(event)
  const body = await parseBody(event, Body)

  await requireFolderWrite(event, body.parentId)

  const { data, error } = await adminDb(event)
    .from('folders')
    .insert({
      parent_id: body.parentId,
      owner_id: user.id,
      name: body.name,
      color: body.color ?? null,
    })
    .select('id, name, parent_id, color, created_at, updated_at')
    .single()

  if (error) throw mapDbError(error)
  return data
})
