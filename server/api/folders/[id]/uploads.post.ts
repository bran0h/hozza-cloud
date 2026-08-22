import { z } from 'zod'
import {
  MAX_FILE_NAME_LENGTH, PRESIGN_TTL, extensionOf, isThumbnailable, resolveMimeType,
} from '~~/shared/constants'
import type { UploadTicket } from '~~/shared/types'

const Body = z.object({
  name: z.string().trim().min(1).max(MAX_FILE_NAME_LENGTH),
  sizeBytes: z.number().int().min(0),
  mimeType: z.string().trim().max(255).default('application/octet-stream'),
})

/**
 * Step 1 of the upload handshake: authorize, reserve a row, hand back a
 * presigned PUT. The bytes then go browser → R2 directly; nothing transits
 * this server.
 */
export default defineEventHandler(async (event): Promise<UploadTicket> => {
  const user = await requireUser(event)
  const folderId = getRouterParam(event, 'id')!
  const body = Body.parse(await readBody(event))

  await requireFolderWrite(event, folderId)

  // R2 has no idea who our users are, so this is the only gate on the object
  // store. Everything below has to happen before a URL is minted.
  const maxUpload = await getSetting(event, 'max_upload_bytes')
  if (body.sizeBytes > maxUpload) {
    throw createError({
      statusCode: 413,
      message: `File is larger than the ${formatBytes(maxUpload)} limit`,
    })
  }

  const db = adminDb(event)
  const { data: profile } = await db
    .from('profiles').select('quota_bytes, used_bytes').eq('id', user.id).single()

  if (profile && Number(profile.used_bytes) + body.sizeBytes > Number(profile.quota_bytes)) {
    const left = Number(profile.quota_bytes) - Number(profile.used_bytes)
    throw createError({
      statusCode: 507,
      message: `Not enough space — ${formatBytes(Math.max(0, left))} remaining`,
    })
  }

  const mimeType = resolveMimeType(body.name, body.mimeType)
  const name = await uniqueName(db, folderId, body.name)

  const { data: file, error } = await db
    .from('files')
    .insert({
      folder_id: folderId,
      owner_id: user.id,
      name,
      extension: extensionOf(name),
      mime_type: mimeType,
      size_bytes: body.sizeBytes,
      status: 'pending',
      preview_status: isThumbnailable(mimeType) ? 'pending' : 'none',
    })
    .select('id')
    .single()

  if (error) throw createError({ statusCode: 500, message: error.message })

  const uploadUrl = await presignPut({
    key: keyFor.original(file.id),
    contentType: mimeType,
    contentLength: body.sizeBytes,
    expiresIn: PRESIGN_TTL.upload,
  })

  return {
    fileId: file.id,
    uploadUrl,
    headers: { 'content-type': mimeType },
    expiresIn: PRESIGN_TTL.upload,
  }
})

/** `report.pdf` → `report (2).pdf`, matching the unique index on (folder, name). */
async function uniqueName(db: any, folderId: string, wanted: string): Promise<string> {
  const { data } = await db
    .from('files').select('name').eq('folder_id', folderId).is('deleted_at', null)
  const taken = new Set<string>((data ?? []).map((r: any) => r.name.toLowerCase()))
  if (!taken.has(wanted.toLowerCase())) return wanted

  const dot = wanted.lastIndexOf('.')
  const stem = dot > 0 ? wanted.slice(0, dot) : wanted
  const ext = dot > 0 ? wanted.slice(dot) : ''
  for (let i = 2; i < 1000; i++) {
    const candidate = `${stem} (${i})${ext}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
  return `${stem} (${Date.now()})${ext}`
}

function formatBytes(n: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++ }
  return `${n.toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}
