import { readExifDate } from '~~/shared/exifDate'
import { generateThumbnail } from '~/utils/thumbnail'
import type { SkippedEntry } from '~/utils/directoryUpload'
import type { UploadTicket } from '~~/shared/types'

export type UploadState =
  'queued' | 'thumbnailing' | 'uploading' | 'finalising' | 'done' | 'error' | 'cancelled'

export interface UploadItem {
  id: string
  file: File
  folderId: string
  /** Present when uploading through a public share link. */
  shareToken?: string
  state: UploadState
  progress: number
  error: string | null
  fileId: string | null
  /**
   * The finished row, as the server wrote it.
   *
   * Kept so a page can put the file into the listing it already has. Reloading
   * the folder after every upload meant a fifty-file drop refetched fifty
   * times, and the grid jumped under the cursor each time.
   */
  row?: Record<string, unknown> | null
  /** Set while a large file is going up in parts, so a cancel can abandon it. */
  uploadId?: string | null
}

/**
 * Something that never became an upload at all.
 *
 * An item in the queue can explain its own failure; these cannot, because they
 * were discarded while the folder was being read and no queue entry was ever
 * made. Keeping them next to the queue is what lets one report answer "why did
 * 812 files go up when the folder holds 840?".
 */
export interface UploadProblem {
  /** Path on disk where there is one, otherwise the file name. */
  name: string
  reason: string
  stage: 'collect' | 'folder' | 'upload'
}

const MAX_CONCURRENT = 3

export function useUploader() {
  const items = useState<UploadItem[]>('upload-queue', () => [])
  const skipped = useState<UploadProblem[]>('upload-skipped', () => [])
  const controllers = new Map<string, XMLHttpRequest>()

  const active = computed(() =>
    items.value.filter((i) => i.state !== 'done' && i.state !== 'error' && i.state !== 'cancelled'),
  )
  const isUploading = computed(() => active.value.length > 0)

  /**
   * Everything that did not end up stored, in one list: files discarded while
   * reading the folder, and queued files whose upload failed.
   */
  const problems = computed<UploadProblem[]>(() => [
    ...skipped.value,
    ...items.value
      .filter((i) => i.state === 'error')
      .map((i) => ({
        name: i.file.name,
        reason: i.error ?? 'Upload failed',
        stage: 'upload' as const,
      })),
  ])

  /** Records items a folder read threw away, so the report can name them. */
  function reportSkipped(entries: SkippedEntry[], stage: UploadProblem['stage'] = 'collect') {
    if (!entries.length) return
    // Also to the console: the report shows the reason, devtools shows the raw
    // path and the order things happened in.
    console.warn(`[upload] ${entries.length} item(s) skipped while reading the folder`, entries)
    skipped.value = [
      ...skipped.value,
      ...entries.map((e) => ({ name: e.path, reason: e.reason, stage })),
    ]
  }

  /** Every file into the same folder — the plain case. */
  function enqueue(files: File[] | FileList, folderId: string, opts: { shareToken?: string } = {}) {
    return enqueueTargeted(
      Array.from(files).map((file) => ({ file, folderId })),
      opts,
    )
  }

  /**
   * Files with individual destinations, for a folder upload where each file
   * belongs to a different directory in the recreated tree.
   */
  function enqueueTargeted(
    targets: Array<{ file: File; folderId: string }>,
    opts: { shareToken?: string } = {},
  ) {
    const added: UploadItem[] = targets.map(({ file, folderId }) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      file,
      folderId,
      shareToken: opts.shareToken,
      state: 'queued' as const,
      progress: 0,
      error: null,
      fileId: null,
      row: null,
    }))
    items.value = [...items.value, ...added]
    void pump()
    return added
  }

  async function pump() {
    const running = items.value.filter(
      (i) => i.state === 'thumbnailing' || i.state === 'uploading' || i.state === 'finalising',
    ).length
    const slots = MAX_CONCURRENT - running
    if (slots <= 0) return

    const next = items.value.filter((i) => i.state === 'queued').slice(0, slots)
    await Promise.all(next.map(run))
  }

  function patch(id: string, p: Partial<UploadItem>) {
    items.value = items.value.map((i) => (i.id === id ? { ...i, ...p } : i))
  }

  async function run(item: UploadItem) {
    try {
      // 1. reserve a row and get a presigned PUT. Share uploads go through
      // /api/share/:token/... — the same handshake, authorised by the link
      // rather than by a session.
      patch(item.id, { state: 'thumbnailing', progress: 0 })
      const ticket = item.shareToken
        ? await $fetch<UploadTicket>(`/api/share/${item.shareToken}/uploads`, {
            method: 'POST',
            body: {
              folderId: item.folderId,
              name: item.file.name,
              sizeBytes: item.file.size,
              mimeType: item.file.type,
            },
          })
        : await $fetch<UploadTicket>(`/api/folders/${item.folderId}/uploads`, {
            method: 'POST',
            body: { name: item.file.name, sizeBytes: item.file.size, mimeType: item.file.type },
          })
      patch(item.id, { fileId: ticket.fileId })

      // 2. thumbnail first — cheap, and a failure here must not abort the upload
      const thumb = await generateThumbnail(item.file)

      /*
       * When the photograph was taken, for the timeline.
       *
       * Only the head of the file: EXIF sits in the APP1 segment right after the
       * JPEG marker, so reading 128 KB of a 40 MB photo is enough. HEIC keeps its
       * metadata in ISO-BMFF boxes that this parser does not read — those are
       * filled in server-side by the backfill, which has libvips.
       */
      let takenAt: string | null = null
      if (item.file.type.startsWith('image/')) {
        try {
          const head = new Uint8Array(await item.file.slice(0, 131_072).arrayBuffer())
          takenAt = readExifDate(head)?.toISOString() ?? null
        } catch {
          // A date is decoration; losing it must not cost the upload.
        }
      }

      // 3. the bytes, straight to R2 — in one PUT, or in parts for a big file
      patch(item.id, { state: 'uploading' })

      if (ticket.multipart) {
        patch(item.id, { uploadId: ticket.multipart.uploadId })
        // `ticket.fileId`, not `item.fileId`: patch() replaces the item in the
        // array rather than mutating it, so this local object still says null.
        await uploadInParts(item, ticket.multipart, ticket.fileId)
      } else {
        await putWithProgress(item.id, ticket.uploadUrl, item.file, ticket.headers, (pct) =>
          patch(item.id, { progress: pct }),
        )
      }

      // 4. thumbnail, if we managed to make one
      let hasPreview = false
      if (thumb.blob) {
        try {
          const previewPath = item.shareToken
            ? `/api/share/${item.shareToken}/files/${ticket.fileId}/preview-url?sizeBytes=${thumb.blob.size}`
            : `/api/files/${ticket.fileId}/preview-url?sizeBytes=${thumb.blob.size}`
          const t = await $fetch<UploadTicket>(previewPath, { method: 'POST' })
          await putWithProgress(item.id, t.uploadUrl, thumb.blob, t.headers)
          hasPreview = true
        } catch (err) {
          console.warn('[upload] preview upload failed', err)
        }
      }

      // 5. server verifies the object landed, then flips the row to ready
      patch(item.id, { state: 'finalising', progress: 100 })
      const completePath = item.shareToken
        ? `/api/share/${item.shareToken}/files/${ticket.fileId}/complete`
        : `/api/files/${ticket.fileId}/complete`
      const row = await $fetch<Record<string, unknown>>(completePath, {
        method: 'POST',
        body: {
          width: thumb.width,
          height: thumb.height,
          durationSeconds: thumb.durationSeconds,
          hasPreview,
          takenAt,
        },
      })

      patch(item.id, { state: 'done', progress: 100, row })
    } catch (err: any) {
      if (item.state === 'cancelled') return
      const reason = err?.data?.message ?? err?.message ?? 'Upload failed'
      // The report shows the reason; the console keeps the whole error, which is
      // the only place a status code or a stack survives.
      console.warn('[upload] failed', item.file.name, reason, err)
      patch(item.id, { state: 'error', error: reason })
    } finally {
      controllers.delete(item.id)
      void pump()
    }
  }

  /**
   * Sends a large file as parts and asks the server to reassemble it.
   *
   * Sequential, not parallel: parallel parts would compete for the same
   * bandwidth while making progress reporting a guess, and the point here is
   * that a dropped connection costs one part rather than the whole file.
   */
  async function uploadInParts(
    item: UploadItem,
    plan: NonNullable<UploadTicket['multipart']>,
    /*
     * Passed in rather than read off `item`.
     *
     * `patch()` is immutable — it rebuilds the array with a new object — so the
     * `item` a caller is holding never gains the fields patched after it was
     * captured. Reading `item.fileId` here posted to
     * `/api/files/null/multipart/complete` and every large upload failed at the
     * final step.
     */
    fileId: string,
  ) {
    const done: Array<{ partNumber: number; etag: string }> = []
    const total = item.file.size

    for (const part of plan.parts) {
      const start = (part.partNumber - 1) * plan.partSize
      const chunk = item.file.slice(start, Math.min(start + plan.partSize, total))

      /*
       * The ETag identifies the part to the assembly step, and reading it
       * requires R2's CORS rules to expose the header — without
       * `ExposeHeaders: ETag` the browser hides it and every large upload fails
       * at the last step with nothing obviously wrong.
       */
      const etag = await putPart(item.id, part.url, chunk, (loaded) => {
        patch(item.id, { progress: Math.round(((start + loaded) / total) * 100) })
      })

      if (!etag) {
        throw new Error(
          'Storage did not return a part identifier — the bucket may need ETag in its CORS exposed headers',
        )
      }
      done.push({ partNumber: part.partNumber, etag })
    }

    await $fetch(`/api/files/${fileId}/multipart/complete`, {
      method: 'POST',
      body: { uploadId: plan.uploadId, parts: done },
    })
  }

  /** One part. Resolves with the ETag the assembly step needs. */
  function putPart(
    id: string,
    url: string,
    body: Blob,
    onProgress: (loaded: number) => void,
  ): Promise<string | null> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      controllers.set(id, xhr)
      xhr.open('PUT', url, true)
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(e.loaded)
      }
      xhr.onload = () =>
        xhr.status >= 200 && xhr.status < 300
          ? resolve(xhr.getResponseHeader('ETag'))
          : reject(new Error(`Storage rejected a part (HTTP ${xhr.status})`))
      xhr.onerror = () => reject(new Error('Network error during upload'))
      xhr.onabort = () => reject(new Error('Cancelled'))
      xhr.send(body)
    })
  }

  /**
   * XHR rather than fetch: `xhr.upload.onprogress` is still the only reliable
   * cross-browser upload progress signal.
   */
  function putWithProgress(
    id: string,
    url: string,
    body: Blob,
    headers: Record<string, string>,
    onProgress?: (pct: number) => void,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      controllers.set(id, xhr)
      xhr.open('PUT', url, true)
      for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v)
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100))
      }
      xhr.onload = () =>
        xhr.status >= 200 && xhr.status < 300
          ? resolve()
          : reject(new Error(`Storage rejected the upload (HTTP ${xhr.status})`))
      xhr.onerror = () => reject(new Error('Network error during upload'))
      xhr.onabort = () => reject(new Error('Cancelled'))
      xhr.send(body)
    })
  }

  function cancel(id: string) {
    controllers.get(id)?.abort()
    const item = items.value.find((i) => i.id === id)
    patch(id, { state: 'cancelled' })

    /*
     * A cancelled multipart upload keeps paying for the parts that landed until
     * it is abandoned. Fire-and-forget: the bucket lifecycle rule collects
     * whatever this misses, which is a day of storage rather than forever.
     */
    if (item?.uploadId && item.fileId) {
      void $fetch(`/api/files/${item.fileId}/multipart`, {
        method: 'DELETE',
        query: { uploadId: item.uploadId },
      }).catch(() => {})
    }
  }

  function clearFinished() {
    items.value = items.value.filter(
      (i) => i.state !== 'done' && i.state !== 'cancelled' && i.state !== 'error',
    )
    skipped.value = []
  }

  return {
    items,
    active,
    isUploading,
    problems,
    reportSkipped,
    enqueue,
    enqueueTargeted,
    cancel,
    clearFinished,
  }
}
