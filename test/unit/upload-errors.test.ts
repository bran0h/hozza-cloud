import { describe, expect, it } from 'vitest'
import { describeUploadError, UploadHttpError } from '~/utils/uploadError'

/** What ofetch throws: the request line as the message, the body as `data`. */
function fetchError(status: number, data?: unknown) {
  return Object.assign(new Error(`[POST] "/api/folders/abc/uploads": ${status} Gateway Timeout`), {
    status,
    data,
  })
}

describe('describeUploadError', () => {
  it('explains a 504 instead of showing the request line', () => {
    // The whole point: "504" and the endpoint told the user nothing they could
    // act on, and the endpoint is not theirs to fix.
    const { reason, detail } = describeUploadError(fetchError(504))
    expect(reason).toMatch(/took too long/i)
    expect(reason).not.toContain('504')
    expect(reason).not.toContain('/api/')
    // Still recoverable for a bug report, just not the headline.
    expect(detail).toContain('504')
  })

  it('treats a timeout as worth retrying and a refusal as not', () => {
    expect(describeUploadError(fetchError(504)).retryable).toBe(true)
    expect(describeUploadError(fetchError(503)).retryable).toBe(true)
    expect(describeUploadError(fetchError(500)).retryable).toBe(true)
    expect(describeUploadError(fetchError(403)).retryable).toBe(false)
    expect(describeUploadError(fetchError(413)).retryable).toBe(false)
    expect(describeUploadError(fetchError(404)).retryable).toBe(false)
  })

  it('prefers a message the API wrote for a person', () => {
    const { reason } = describeUploadError(
      fetchError(400, { message: 'Your storage quota is full' }),
    )
    expect(reason).toBe('Your storage quota is full.')
  })

  it('keeps the status verdict even when the server supplied the wording', () => {
    // A 5xx is transient whatever prose it chose to describe itself with.
    const failure = describeUploadError(fetchError(503, { message: 'Database is restarting' }))
    expect(failure.reason).toBe('Database is restarting.')
    expect(failure.retryable).toBe(true)
  })

  it('ignores the HTML error page a proxy returns on a 5xx', () => {
    const html = '<html><head><title>504 Gateway Time-out</title></head></html>'
    const { reason } = describeUploadError(fetchError(504, { message: html }))
    expect(reason).not.toContain('<')
    expect(reason).toMatch(/took too long/i)
  })

  it('reads an expired storage link as retryable, since a retry mints a new one', () => {
    const expired = describeUploadError(
      new UploadHttpError('Storage rejected the upload (HTTP 403)', 403, 'storage'),
    )
    expect(expired.reason).toMatch(/expired/i)
    expect(expired.retryable).toBe(true)

    // The same code from our own API means the user simply may not upload here.
    expect(describeUploadError(fetchError(403)).retryable).toBe(false)
  })

  it('names a dropped connection rather than blaming the file', () => {
    const { reason, retryable } = describeUploadError(new TypeError('Load failed'))
    expect(reason).toMatch(/connection/i)
    expect(retryable).toBe(true)
  })

  it('does not present a cancel as a failure', () => {
    expect(describeUploadError(new Error('Cancelled')).reason).toMatch(/cancelled/i)
  })
})
