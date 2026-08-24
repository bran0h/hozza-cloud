import { ZipArchive } from 'archiver'
import type { Readable } from 'node:stream'
import type { H3Event } from 'h3'

/**
 * Caps, because this runs inside a serverless invocation with a time limit.
 *
 * The archive is streamed, so memory is not the constraint — wall clock is. A
 * zip that gets killed at 60 seconds hands the browser a truncated file with no
 * error, which is worse than refusing up front and saying why.
 */
export const ZIP_MAX_BYTES = 1024 * 1024 * 1024
export const ZIP_MAX_FILES = 2_000

/** Types where deflate spends CPU to save almost nothing. */
const ALREADY_COMPRESSED =
  /^(image\/(jpeg|png|webp|avif|gif|heic|heif)|video\/|audio\/|application\/(zip|gzip|x-7z|x-rar))/

export interface ZipEntry {
  id: string
  name: string
  mimeType: string
  /** Path inside the archive, including the folder structure. */
  path: string
}

/**
 * Streams a zip of the given files to the response.
 *
 * Nothing is buffered: each object is piped from storage into the archive and
 * out to the client as it goes.
 *
 * A file that has vanished from storage is skipped rather than failing the whole
 * download — one missing object should not cost someone the other nine hundred.
 */
export async function streamZip(event: H3Event, entries: ZipEntry[], filename: string) {
  // archiver 8 exposes the format as a class rather than a factory.
  const archive = new ZipArchive({
    // Media is already compressed; deflating it burns the very CPU this needs.
    zlib: { level: 6 },
  })

  setResponseHeaders(event, {
    'Content-Type': 'application/zip',
    'Content-Disposition': contentDisposition('attachment', filename),
    // The size is unknown until it is built, so no Content-Length: the client
    // gets a chunked response and a progress bar that cannot show a total.
    'Cache-Control': 'private, no-store',
  })

  // Errors after the first byte cannot become a status code — the response is
  // already streaming — so they are logged and the stream is ended.
  archive.on('warning', (err: unknown) => console.warn('[zip] warning', err))
  archive.on('error', (err: unknown) => console.error('[zip] failed mid-stream', err))

  // archiver is a Node Readable in all but its published types.
  const stream = archive as unknown as Readable

  // Queue the entries, then let archiver pull each stream as it needs it.
  void (async () => {
    for (const entry of entries) {
      const body = await getObjectStream(keyFor.original(entry.id))
      if (!body) {
        console.warn('[zip] skipping a file with no object in storage', entry.id)
        continue
      }
      archive.append(body, {
        name: entry.path,
        store: ALREADY_COMPRESSED.test(entry.mimeType || ''),
      })
    }
    await archive.finalize()
  })()

  return sendStream(event, stream)
}

/**
 * Builds the entry list for a folder and everything under it.
 *
 * Paths are rebuilt from the folder tree so the archive opens with the same
 * shape it had in the drive, and a name that collides at one level (two files
 * called `notes.txt` in different subfolders) stays distinct.
 */
export async function collectFolderEntries(
  event: H3Event,
  rootId: string,
): Promise<{ entries: ZipEntry[]; bytes: number; rootName: string }> {
  const db = adminDb(event)

  const { data: root } = await db
    .from('folders')
    .select('id, name')
    .eq('id', rootId)
    .is('deleted_at', null)
    .single()

  if (!root) throw createError({ statusCode: 404, message: 'Folder not found' })

  const { data: descendants } = await db
    .from('folders')
    .select('id, name, parent_id')
    .contains('ancestor_ids', [rootId])
    .is('deleted_at', null)

  const folderIds = [rootId, ...(descendants ?? []).map((f: any) => f.id)]

  const { data: files } = await db
    .from('files')
    .select('id, name, mime_type, size_bytes, folder_id')
    .in('folder_id', folderIds)
    .eq('status', 'ready')
    .is('deleted_at', null)

  // Relative path per folder, walked from the root down.
  const byId = new Map<string, { name: string; parent_id: string | null }>()
  for (const f of descendants ?? []) byId.set(f.id, { name: f.name, parent_id: f.parent_id })

  const pathFor = (folderId: string): string => {
    if (folderId === rootId) return ''
    const parts: string[] = []
    let cursor: string | null = folderId
    for (let hops = 0; cursor && cursor !== rootId && hops < 64; hops++) {
      const node = byId.get(cursor)
      if (!node) break
      parts.unshift(node.name)
      cursor = node.parent_id
    }
    return parts.join('/')
  }

  let bytes = 0
  const entries: ZipEntry[] = (files ?? []).map((f: any) => {
    bytes += Number(f.size_bytes)
    const dir = pathFor(f.folder_id)
    return {
      id: f.id,
      name: f.name,
      mimeType: f.mime_type,
      path: dir ? `${dir}/${f.name}` : f.name,
    }
  })

  return { entries, bytes, rootName: root.name }
}

/** The shared refusal, so both the drive and the share view say the same thing. */
export function assertZipIsReasonable(entries: ZipEntry[], bytes: number) {
  if (!entries.length) {
    throw createError({ statusCode: 400, message: 'There is nothing in that folder to download' })
  }
  if (entries.length > ZIP_MAX_FILES) {
    throw createError({
      statusCode: 413,
      message: `That folder has ${entries.length} files. Zip downloads are limited to ${ZIP_MAX_FILES}.`,
    })
  }
  if (bytes > ZIP_MAX_BYTES) {
    throw createError({
      statusCode: 413,
      message: `That folder is too large to zip. Download it in parts, or open it and take files individually.`,
    })
  }
}
