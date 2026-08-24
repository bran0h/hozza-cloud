import { generateThumbnail } from '~/utils/thumbnail'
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
}

const MAX_CONCURRENT = 3

export function useUploader() {
  const items = useState<UploadItem[]>('upload-queue', () => [])
  const controllers = new Map<string, XMLHttpRequest>()

  const active = computed(() =>
    items.value.filter((i) => i.state !== 'done' && i.state !== 'error' && i.state !== 'cancelled'),
  )
  const isUploading = computed(() => active.value.length > 0)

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

      // 3. the bytes, straight to R2
      patch(item.id, { state: 'uploading' })
      await putWithProgress(item.id, ticket.uploadUrl, item.file, ticket.headers, (pct) =>
        patch(item.id, { progress: pct }),
      )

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
        },
      })

      patch(item.id, { state: 'done', progress: 100, row })
    } catch (err: any) {
      if (item.state === 'cancelled') return
      patch(item.id, {
        state: 'error',
        error: err?.data?.message ?? err?.message ?? 'Upload failed',
      })
    } finally {
      controllers.delete(item.id)
      void pump()
    }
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
    patch(id, { state: 'cancelled' })
  }

  function clearFinished() {
    items.value = items.value.filter(
      (i) => i.state !== 'done' && i.state !== 'cancelled' && i.state !== 'error',
    )
  }

  return { items, active, isUploading, enqueue, enqueueTargeted, cancel, clearFinished }
}
