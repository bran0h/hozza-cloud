import { z } from 'zod'
import { MAX_FILE_NAME_LENGTH } from '~~/shared/constants'

const MAX_PATHS = 500
const MAX_DEPTH = 20

const Body = z.object({
  paths: z.array(z.string().min(1).max(2000)).min(1).max(MAX_PATHS),
})

/**
 * Creates the directory structure for a folder upload and returns
 * `{ "Photos/2026": "<uuid>" }` for every path requested.
 *
 * One call for the whole tree rather than a request per directory: a modest
 * photo library is hundreds of folders, and doing it incrementally from the
 * browser would be that many round trips before a single byte moves.
 *
 * Existing folders are reused rather than duplicated, so re-uploading a folder
 * merges into it. Files inside still get the usual `name (2).jpg` treatment, so
 * nothing is overwritten.
 */
export default defineEventHandler(async (event) => {
  const user = await requireCloud(event)
  const rootId = getRouterParam(event, 'id')!
  const body = await parseBody(event, Body)

  await requireFolderWrite(event, rootId)

  const segmentsByPath = new Map<string, string[]>()
  for (const raw of body.paths) {
    const segments = sanitisePath(raw)
    if (segments.length) segmentsByPath.set(segments.join('/'), segments)
  }

  // Shallowest first, so a parent always exists before its children.
  const ordered = [...segmentsByPath.values()].sort((a, b) => a.length - b.length)

  const db = adminDb(event)
  const resolved = new Map<string, string>()

  for (const segments of ordered) {
    let parentId = rootId
    for (let i = 0; i < segments.length; i++) {
      const key = segments.slice(0, i + 1).join('/')
      const cached = resolved.get(key)
      if (cached) {
        parentId = cached
        continue
      }
      parentId = await findOrCreate(db, parentId, segments[i]!, user.id)
      resolved.set(key, parentId)
    }
  }

  await audit(event, 'folder.tree', 'folder', rootId, { created: resolved.size })
  return Object.fromEntries(resolved)
})

/**
 * Paths come from the browser's `webkitRelativePath`, which is not a trusted
 * value. Strip anything that could escape the target folder or produce a name
 * the database will reject.
 */
function sanitisePath(raw: string): string[] {
  return (
    raw
      .split('/')
      .map((s) => s.trim())
      .filter((s) => s && s !== '.' && s !== '..')
      // eslint-disable-next-line no-control-regex
      .map((s) => s.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, MAX_FILE_NAME_LENGTH))
      .filter(Boolean)
      .slice(0, MAX_DEPTH)
  )
}

async function findOrCreate(
  db: any,
  parentId: string,
  name: string,
  ownerId: string,
): Promise<string> {
  const { data: existing } = await db
    .from('folders')
    .select('id')
    .eq('parent_id', parentId)
    .ilike('name', name)
    .is('deleted_at', null)
    .maybeSingle()
  if (existing) return existing.id

  const { data, error } = await db
    .from('folders')
    .insert({ parent_id: parentId, owner_id: ownerId, name })
    .select('id')
    .single()

  if (error) {
    // Another request in the same upload created it first; the unique index on
    // (parent_id, lower(name)) is what makes this safe to race on.
    if (error.code === '23505') {
      const { data: raced } = await db
        .from('folders')
        .select('id')
        .eq('parent_id', parentId)
        .ilike('name', name)
        .is('deleted_at', null)
        .maybeSingle()
      if (raced) return raced.id
    }
    throw mapDbError(error)
  }
  return data.id
}
