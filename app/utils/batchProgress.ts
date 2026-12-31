import type { UploadItem } from '~/composables/useUploader'

/**
 * How far along the queue is, 0–99, weighted by size so one large video is not
 * worth the same as a text file. Null when nothing is uploading.
 */
export function batchProgress(
  items: Array<Pick<UploadItem, 'state' | 'progress'> & { file: { size: number } }>,
): number | null {
  let total = 0
  let sent = 0
  let active = false
  for (const { state, progress, file } of items) {
    if (state === 'cancelled' || state === 'error') continue
    if (state !== 'done') active = true
    // An empty file still counts for something, or a batch of them divides by zero.
    const size = Math.max(1, file.size)
    total += size
    sent += size * (progress / 100)
  }
  // Not 100 while anything is left: the server still has to confirm the last file.
  return active ? Math.min(99, Math.floor((sent / total) * 100)) : null
}
