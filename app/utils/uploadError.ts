/**
 * Turns an upload failure into something a person can act on.
 *
 * The queue used to show whatever the thrown error happened to say, which for
 * ofetch is the request line — `[POST] "/api/folders/x/uploads": 504 Gateway
 * Timeout`. That names the endpoint and the number and nothing a person can do
 * about either. So: one sentence explaining what went wrong, the original text
 * kept separately as `detail` for a bug report, and a verdict on whether trying
 * again could possibly help.
 */

/** A non-2xx response, from our API or from storage, with the code preserved. */
export class UploadHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Which hop failed — the same code means different things on each. */
    readonly hop: 'server' | 'storage',
  ) {
    super(message)
    this.name = 'UploadHttpError'
  }
}

export interface UploadFailure {
  /** A full sentence, safe to show on its own. */
  reason: string
  /** The raw error text, for the report and for pasting into an issue. */
  detail?: string
  /**
   * Whether sending the same file again could succeed.
   *
   * A timeout is worth another go; "you are not allowed to upload here" will
   * fail identically every time, and offering a Retry button for it only wastes
   * the bandwidth and the user's patience.
   */
  retryable: boolean
}

type Verdict = { reason: string; retryable: boolean }

/**
 * What a status code means when it comes from our own API.
 *
 * Only the ones an upload can realistically produce; anything else falls
 * through to the class-based wording below.
 */
const SERVER_REASONS: Record<number, Verdict> = {
  400: { reason: 'The server rejected the file details.', retryable: false },
  401: {
    reason: 'Your session has expired. Sign in again, then upload the file once more.',
    retryable: false,
  },
  403: { reason: 'You are not allowed to upload to this folder.', retryable: false },
  404: {
    reason: 'The destination folder no longer exists — it may have been moved or deleted.',
    retryable: false,
  },
  409: { reason: 'A file with this name is already being uploaded here.', retryable: false },
  413: { reason: 'The file is larger than this server accepts.', retryable: false },
  429: { reason: 'Too many uploads at once. Wait a moment and try again.', retryable: true },
  507: { reason: 'There is not enough storage space left for this file.', retryable: false },
}

/** The same numbers, but from the presigned PUT to R2. */
const STORAGE_REASONS: Record<number, Verdict> = {
  400: { reason: 'Storage rejected the file.', retryable: false },
  // The link is signed with a short expiry, and a retry mints a fresh one.
  403: { reason: 'The upload link expired before the file finished going up.', retryable: true },
  404: { reason: 'The storage bucket did not accept the upload link.', retryable: false },
  413: { reason: 'The file is larger than storage accepts in one upload.', retryable: false },
}

function verdictForStatus(status: number, hop: 'server' | 'storage'): Verdict {
  const known = hop === 'storage' ? STORAGE_REASONS[status] : SERVER_REASONS[status]
  if (known) return known

  const where = hop === 'storage' ? 'Storage' : 'The server'

  // 502/503/504 are the ones people actually hit, and all three read the same
  // from here: something in front of the app gave up waiting.
  if (status === 504 || status === 408)
    return {
      reason: `${where} took too long to respond and the connection timed out. Large files on a slow connection are the usual cause — nothing was saved, so this is worth retrying.`,
      retryable: true,
    }
  if (status === 502 || status === 503)
    return {
      reason: `${where} is temporarily unavailable. Nothing was saved — try again in a few minutes.`,
      retryable: true,
    }
  if (status >= 500)
    return { reason: `${where} hit an error while saving the file.`, retryable: true }
  if (status >= 400) return { reason: `${where} refused the upload.`, retryable: false }
  return { reason: `${where} returned an unexpected response.`, retryable: false }
}

/**
 * Pulls the status out of whatever shape the error arrived in: our
 * UploadHttpError, an ofetch FetchError, or a plain `{ statusCode }`.
 */
function statusOf(err: any): number | null {
  const status = err?.status ?? err?.statusCode ?? err?.response?.status
  return typeof status === 'number' && status > 0 ? status : null
}

export function describeUploadError(err: unknown): UploadFailure {
  const e = err as any
  const detail: string | undefined = e?.message || undefined

  if (e?.name === 'AbortError' || detail === 'Cancelled')
    return { reason: 'Upload cancelled.', retryable: true }

  /*
   * A message the API wrote for a person beats anything guessed from a status
   * code — `createError({ statusMessage })` is where the specific reasons live
   * (quota exhausted, unsupported type). Guard against the HTML error page a
   * proxy returns on a 5xx, which arrives in the same field.
   */
  const fromApi = e?.data?.message ?? e?.data?.statusMessage ?? e?.data?.error
  const status = statusOf(e)
  if (typeof fromApi === 'string' && fromApi.trim() && !fromApi.includes('<')) {
    const trimmed = fromApi.trim()
    return {
      reason: /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`,
      detail,
      // The wording is the server's, the verdict still comes from the code: a
      // 5xx is transient whatever it chose to say about itself.
      retryable: status ? verdictForStatus(status, 'server').retryable : false,
    }
  }

  if (status) {
    const verdict = verdictForStatus(status, e?.hop === 'storage' ? 'storage' : 'server')
    return { ...verdict, detail }
  }

  // No status at all: the request never got an answer.
  if (e?.name === 'TypeError' || /fetch|network|load failed|timed out/i.test(detail ?? ''))
    return {
      reason: 'Lost the connection to the server. Check your network and try again.',
      detail,
      retryable: true,
    }

  return {
    reason: detail ? `Upload failed — ${detail}` : 'Upload failed for an unknown reason.',
    detail,
    // Unknown means unknown: one more attempt is cheap next to a file the user
    // has to find and drag in again.
    retryable: true,
  }
}
