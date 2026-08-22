import { z } from 'zod'
import { MAX_FILE_NAME_LENGTH } from '~~/shared/constants'

const Body = z.object({
  parentId: z.string().uuid(),
  name: z.string().trim().min(1).max(MAX_FILE_NAME_LENGTH),
})

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const body = Body.parse(await readBody(event))

  await requireFolderWrite(event, body.parentId)

  const { data, error } = await adminDb(event)
    .from('folders')
    .insert({ parent_id: body.parentId, owner_id: user.id, name: body.name })
    .select('id, name, parent_id, created_at, updated_at')
    .single()

  if (error) throw mapDbError(error)
  return data
})
