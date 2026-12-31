import { readExifDate } from '~~/shared/exifDate'
import { generateThumbnail } from '~/utils/thumbnail'
import { describeUploadError, UploadHttpError } from '~/utils/uploadError'
import {
  clearFailureLog,
  loadFailureLog,
  saveFailureLog,
  type LoggedFailure,
} from '~/utils/uploadFailureLog'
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
  /**
   * The original error text behind `error`.
   *
   * `error` is written for a person ("The server took too long to respond…");
   * this is the `[POST] "/api/…": 504` it came from, which is what a bug
   * report needs.
   */
  errorDetail?: string | null
  /** False when sending the same bytes again is certain to fail the same way. */
  errorRetryable?: boolean
  /**
   * Where a retry should pick up.
   *
   * `finalise` means the bytes are already in storage and only the last hop —
   * regenerating the thumbnail and telling the server the object landed —
   * needs doing again. Re-sending a 4 GB video because one 200-byte POST timed
   * out is the thing this exists to avoid.
   */
  resumeFrom?: 'start' | 'finalise'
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
  /** Raw error text behind `reason`, when there was one. */
  detail?: string
  /**
   * Whether another attempt could succeed. With `itemId` it means "press
   * Retry"; without one it means "pick the file again".
   */
  retryable?: boolean
  /** Epoch ms. Set on entries restored from an earlier page load. */
  at?: number
  /**
   * The queue entry this came from, when the file is still in memory and can be
   * sent again. Absent for anything restored from the log: a browser will not
   * hand back a `File` the user picked before the page reloaded, so those have
   * to be re-selected rather than retried.
   */
  itemId?: string
}

const MAX_CONCURRENT = 3

/**
 * Whether the persisted failure log has been read this page load. Module scope
 * rather than `useState`: it is only ever set behind an `import.meta.client`
 * guard, so a server request never touches it.
 */
let hydrated = false

/**
 * The request in flight for each item, so it can be aborted.
 *
 * Module scope, not one map per `useUploader()` call: the page that enqueues and
 * the queue panel that cancels are different callers. With a map each, Cancel
 * looked in an empty one, and the file kept uploading behind a "Cancelled" label.
 * Client-only in practice, since nothing uploads during SSR.
 */
const controllers = new Map<string, XMLHttpRequest>()

export function useUploader() {
  /*
   * Shallow: entries are always replaced whole, never edited in place, so deep
   * reactivity buys nothing. It cost plenty, though. Every filter over the queue
   * went through a proxy per field per item, and a folder upload is thousands of
   * items filtered on every state change.
   */
  const items = useState<UploadItem[]>('upload-queue', () => shallowRef([]))
  const skipped = useState<UploadProblem[]>('upload-skipped', () => [])
  /**
   * Failures from earlier page loads, read back from localStorage.
   *
   * Kept apart from `skipped` because these have no `File` behind them any
   * more: they can be read and copied, but only re-selecting the files can
   * actually retry them.
   */
  const logged = useState<LoggedFailure[]>('upload-failure-log', () => [])

  // One read per page load, on the client only — `useState` survives navigation
  // but not a reload, and localStorage does not exist on the server.
  if (import.meta.client && !hydrated) {
    hydrated = true
    logged.value = loadFailureLog()
  }

  const active = computed(() =>
    items.value.filter((i) => i.state !== 'done' && i.state !== 'error' && i.state !== 'cancelled'),
  )
  const isUploading = computed(() => active.value.length > 0)

  /**
   * Everything that did not end up stored, in one list: files discarded while
   * reading the folder, queued files whose upload failed, and failures kept
   * from earlier page loads.
   */
  const problems = computed<UploadProblem[]>(() => {
    const live: UploadProblem[] = [
      ...skipped.value,
      ...items.value
        .filter((i) => i.state === 'error')
        .map((i) => ({
          name: i.file.name,
          reason: i.error ?? 'Upload failed',
          detail: i.errorDetail ?? undefined,
          retryable: i.errorRetryable !== false,
          stage: 'upload' as const,
          // Only set where sending it again could actually work — the report
          // uses its presence to decide whether to offer a Retry.
          itemId: i.errorRetryable === false ? undefined : i.id,
        })),
    ]

    /*
     * Everything live is also in the log, so the log can only contribute what
     * this page load has no entry for. Without this a file that failed a minute
     * ago was listed twice — once as a retryable queue entry and once as its own
     * saved copy — and the count above the report was double the truth.
     */
    const seen = new Set(live.map((p) => `${p.stage}|${p.name}`))
    return [
      ...live,
      ...logged.value
        .filter((e) => !seen.has(`${e.stage}|${e.name}`))
        .map((e) => ({
          name: e.name,
          reason: e.reason,
          detail: e.detail,
          stage: e.stage,
          at: e.at,
          retryable: e.retryable,
        })),
    ]
  })

  /**
   * Failures worth another attempt: the file is still in memory *and* the error
   * was not a permanent refusal.
   */
  const retryable = computed(() =>
    items.value.filter((i) => i.state === 'error' && i.errorRetryable !== false),
  )

  /**
   * Adds to the list that outlives this page load.
   *
   * One entry per name and stage: a file retried four times and failing four
   * times is still one missing file, and appending each attempt would grow the
   * report — and the stored blob — with nothing new in it.
   */
  function log(entries: Array<Omit<LoggedFailure, 'at'>>) {
    if (!entries.length) return
    const at = Date.now()
    const replaced = new Set(entries.map((e) => `${e.stage} ${e.name}`))
    logged.value = [
      ...logged.value.filter((e) => !replaced.has(`${e.stage} ${e.name}`)),
      ...entries.map((e) => ({ ...e, at })),
    ]
    saveFailureLog(logged.value)
  }

  /**
   * Drops a name from the log once it has gone up after all.
   *
   * Matched by name rather than by queue id: the whole point is that a file
   * logged before a reload can be picked again, and the second attempt is a
   * different queue entry. Two files with the same name in different folders
   * will clear each other, which is a better failure than a report insisting a
   * file is missing when it is sitting in the drive.
   */
  function forget(name: string) {
    if (!logged.value.some((e) => e.name === name || e.name.endsWith(`/${name}`))) return
    logged.value = logged.value.filter((e) => e.name !== name && !e.name.endsWith(`/${name}`))
    saveFailureLog(logged.value)
  }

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
    // `.DS_Store` and friends were meant to be dropped; remembering them past a
    // reload would keep the queue reporting problems after a clean upload.
    log(
      entries.filter((e) => !e.deliberate).map((e) => ({ name: e.path, reason: e.reason, stage })),
    )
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

  /**
   * Replaces one entry. The array is replaced too, since `items` is shallow.
   *
   * A cancelled item stays cancelled. `run()` may be between two awaits when
   * the cancel arrives, and its next patch would bring the item back to life.
   */
  function patch(id: string, p: Partial<UploadItem>) {
    const at = items.value.findIndex((i) => i.id === id)
    const item = items.value[at]
    if (!item || item.state === 'cancelled') return
    // XHR reports progress far more often than the whole percent changes.
    if ((Object.keys(p) as Array<keyof UploadItem>).every((k) => item[k] === p[k])) return
    const next = items.value.slice()
    next[at] = { ...item, ...p }
    items.value = next
  }

  /** Stops `run()` at the next step once the item has been cancelled. */
  function assertLive(id: string) {
    if (current(id)?.state === 'cancelled') throw new Error('Cancelled')
  }

  /** The item as it stands now — `patch()` replaces objects, so a captured one goes stale. */
  function current(id: string): UploadItem | undefined {
    return items.value.find((i) => i.id === id)
  }

  async function run(item: UploadItem) {
    /*
     * A retry of an upload whose bytes already landed skips straight to the
     * last hop. `fileId` proves the row was reserved and the object was PUT —
     * the only step left is regenerating the thumbnail (cheap, and needed for
     * the dimensions) and asking the server to verify and flip the row.
     */
    const resuming = item.resumeFrom === 'finalise' && !!item.fileId
    let fileId = item.fileId ?? ''

    try {
      // 1. reserve a row and get a presigned PUT. Share uploads go through
      // /api/share/:token/... — the same handshake, authorised by the link
      // rather than by a session.
      patch(item.id, { state: 'thumbnailing', progress: resuming ? 100 : 0 })
      let ticket: UploadTicket | null = null
      if (!resuming) {
        ticket = item.shareToken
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
        fileId = ticket.fileId
        assertLive(item.id)
        patch(item.id, { fileId })
      }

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

      // 3. the bytes, straight to R2 — in one PUT, or in parts for a big file.
      // Skipped on a finalise-only retry: they are already in the bucket.
      assertLive(item.id)
      if (ticket) {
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
      }

      // 4. thumbnail, if we managed to make one
      let hasPreview = false
      if (thumb.blob) {
        try {
          const previewPath = item.shareToken
            ? `/api/share/${item.shareToken}/files/${fileId}/preview-url?sizeBytes=${thumb.blob.size}`
            : `/api/files/${fileId}/preview-url?sizeBytes=${thumb.blob.size}`
          const t = await $fetch<UploadTicket>(previewPath, { method: 'POST' })
          await putWithProgress(item.id, t.uploadUrl, thumb.blob, t.headers)
          hasPreview = true
        } catch (err) {
          console.warn('[upload] preview upload failed', err)
        }
      }

      // 5. server verifies the object landed, then flips the row to ready
      assertLive(item.id)
      patch(item.id, { state: 'finalising', progress: 100 })
      const completePath = item.shareToken
        ? `/api/share/${item.shareToken}/files/${fileId}/complete`
        : `/api/files/${fileId}/complete`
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

      patch(item.id, {
        state: 'done',
        progress: 100,
        row,
        error: null,
        errorDetail: null,
        resumeFrom: undefined,
      })
      forget(item.file.name)
    } catch (err: any) {
      /*
       * The live state, not the captured one: `cancel()` patches the item while
       * this function is still holding the object from before, so reading
       * `item.state` here saw 'uploading' and a deliberate cancel was recorded
       * as a failure.
       */
      const state = current(item.id)?.state
      if (state === 'cancelled') return

      const { reason, detail, retryable: canRetry } = describeUploadError(err)
      const status = err?.status ?? err?.statusCode
      // The report shows the sentence; the console keeps the whole error, which
      // is the only place a status code or a stack survives.
      console.warn('[upload] failed', item.file.name, reason, err)

      /*
       * Only the last hop failed if we got as far as 'finalising' — the object
       * is in storage and a retry has no reason to send it again. Anything
       * earlier has to start over: a half-finished multipart upload cannot be
       * resumed with a new ticket.
       */
      /*
       * A resume that comes back 404 or 410 has lost the reservation it was
       * finishing — the row was cleaned up, so the next attempt has to start
       * from a new ticket rather than keep asking about a file that is gone.
       */
      const staleResume = resuming && (status === 404 || status === 410)
      const canFinalise = state === 'finalising' && !!current(item.id)?.fileId && !staleResume

      patch(item.id, {
        state: 'error',
        error: reason,
        errorDetail: detail ?? null,
        errorRetryable: canRetry || staleResume,
        resumeFrom: canFinalise ? 'finalise' : 'start',
        fileId: staleResume ? null : (current(item.id)?.fileId ?? null),
      })
      // Logged whether or not it can be retried: the point of the log is to
      // answer "what is missing from my drive", and a permanent refusal is
      // exactly the kind of thing worth still knowing about tomorrow.
      log([{ name: item.file.name, reason, detail, stage: 'upload', retryable: canRetry }])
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
      assertLive(item.id)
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
          : reject(
              new UploadHttpError(
                `Storage rejected a part (HTTP ${xhr.status})`,
                xhr.status,
                'storage',
              ),
            )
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
          : reject(
              new UploadHttpError(
                `Storage rejected the upload (HTTP ${xhr.status})`,
                xhr.status,
                'storage',
              ),
            )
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

  /**
   * Sends a failed item again, from as late a point as it can.
   *
   * Permanent refusals are left alone — a 403 or a file over the size limit
   * will land in exactly the same place, and burning the upload again teaches
   * nobody anything.
   */
  function retry(id: string) {
    const item = current(id)
    if (!item || item.state !== 'error' || item.errorRetryable === false) return
    patch(id, {
      state: 'queued',
      error: null,
      errorDetail: null,
      errorRetryable: undefined,
      // A restart needs a fresh row and a fresh link; a finalise-only retry
      // keeps the fileId it already has.
      fileId: item.resumeFrom === 'finalise' ? item.fileId : null,
      uploadId: null,
      progress: item.resumeFrom === 'finalise' ? 100 : 0,
    })
    void pump()
  }

  /** Every failure that can be retried, in one go. */
  function retryAll() {
    for (const item of retryable.value) retry(item.id)
  }

  function clearFinished() {
    items.value = items.value.filter(
      (i) => i.state !== 'done' && i.state !== 'cancelled' && i.state !== 'error',
    )
    skipped.value = []
    clearProblems()
  }

  /**
   * Forgets the whole problem list, including the persisted one — the user
   * saying "I have seen this". Nothing else empties the log, so it survives
   * reloads until it is dismissed.
   */
  function clearProblems() {
    skipped.value = []
    logged.value = []
    clearFailureLog()
  }

  return {
    items,
    active,
    isUploading,
    problems,
    retryable,
    reportSkipped,
    enqueue,
    enqueueTargeted,
    cancel,
    retry,
    retryAll,
    clearFinished,
    clearProblems,
  }
}
