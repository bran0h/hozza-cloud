/**
 * Failed uploads, kept across reloads.
 *
 * A folder upload that loses twenty files to a timeout is worth retrying, but
 * the queue only lived in memory: a refresh — or the tab being closed while a
 * hundred files went up overnight — took the list of what was missing with it,
 * and the only way back was to compare the drive against Finder by hand.
 *
 * localStorage rather than a cookie: this can be hundreds of paths, and the
 * server never needs to see it.
 *
 * The `File` objects themselves cannot be persisted — a browser will not hand
 * back a handle to a file the user picked in an earlier page load — so a
 * restored entry can be read and re-selected, not retried in place. That is why
 * the log carries `retryable`.
 */

const KEY = 'hozza-cloud:upload-failures'

/** Enough to explain a big folder upload, small enough to stay under the quota. */
const MAX_ENTRIES = 500

export interface LoggedFailure {
  /** Path on disk where there was one, otherwise the file name. */
  name: string
  reason: string
  detail?: string
  stage: 'collect' | 'folder' | 'upload'
  /** Epoch ms, so the report can say when this happened. */
  at: number
  /**
   * Whether the failure was transient. A restored entry can never be retried in
   * place, but this is what decides between "pick these files again" and "this
   * will fail the same way".
   */
  retryable?: boolean
}

export function loadFailureLog(): LoggedFailure[] {
  if (import.meta.server) return []
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    // Written by an older version, or by hand: keep only what is usable rather
    // than letting one bad row break the report.
    return parsed.filter(
      (e): e is LoggedFailure =>
        !!e &&
        typeof e.name === 'string' &&
        typeof e.reason === 'string' &&
        typeof e.at === 'number',
    )
  } catch {
    return []
  }
}

export function saveFailureLog(entries: LoggedFailure[]) {
  if (import.meta.server) return
  try {
    // Newest kept: an old failure matters less than the upload that just broke.
    localStorage.setItem(KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)))
  } catch {
    // A full or disabled localStorage must not take the upload with it.
  }
}

export function clearFailureLog() {
  if (import.meta.server) return
  try {
    localStorage.removeItem(KEY)
  } catch {
    // Nothing to do — the report simply keeps showing what it has.
  }
}
