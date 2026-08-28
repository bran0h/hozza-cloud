import { beforeEach, describe, expect, it } from 'vitest'
import { useUploader, type UploadItem } from '~/composables/useUploader'
import { loadFailureLog } from '~/utils/uploadFailureLog'

function failedItem(over: Partial<UploadItem> = {}): UploadItem {
  return {
    id: 'i1',
    file: new File(['x'], 'holiday.jpg'),
    folderId: 'f',
    state: 'error',
    progress: 40,
    error: 'The server took too long to respond.',
    errorDetail: '[POST] "/api/files/1/complete": 504',
    errorRetryable: true,
    fileId: null,
    row: null,
    ...over,
  }
}

describe('failed uploads', () => {
  beforeEach(() => {
    const { items, clearProblems } = useUploader()
    items.value = []
    clearProblems()
  })

  it('offers a retry only where another attempt could work', () => {
    const { items, problems, retryable } = useUploader()
    items.value = [
      failedItem({ id: 'transient', errorRetryable: true }),
      failedItem({ id: 'refused', errorRetryable: false, error: 'You are not allowed.' }),
    ]

    expect(retryable.value.map((i) => i.id)).toEqual(['transient'])
    // The report decides by whether an entry carries a queue id, so a permanent
    // refusal must not carry one — a Retry button there only burns bandwidth.
    const byReason = new Map(problems.value.map((p) => [p.reason, p]))
    expect(byReason.get('The server took too long to respond.')?.itemId).toBe('transient')
    expect(byReason.get('You are not allowed.')?.itemId).toBeUndefined()
  })

  it('resends only the last hop when the bytes are already in storage', () => {
    /*
     * A 4 GB video whose one small "the object landed" POST timed out does not
     * need sending again — the retry keeps the reserved row and picks up at the
     * handshake.
     */
    const { items, retry } = useUploader()
    items.value = [failedItem({ fileId: 'file-1', resumeFrom: 'finalise', progress: 100 })]

    retry('i1')

    // Queued and then picked up immediately by the pump, so the useful
    // assertion is what the retry preserved rather than the momentary state.
    const item = items.value[0]!
    expect(item.state).not.toBe('error')
    expect(item.fileId).toBe('file-1')
    expect(item.progress).toBe(100)
    expect(item.error).toBeNull()
  })

  it('starts over when the failure came before the bytes landed', () => {
    // A half-finished upload cannot be resumed against the old reservation: the
    // ticket and any multipart upload id are spent.
    const { items, retry } = useUploader()
    items.value = [failedItem({ fileId: 'file-1', resumeFrom: 'start', uploadId: 'mp-1' })]

    retry('i1')

    const item = items.value[0]!
    expect(item.state).not.toBe('error')
    expect(item.fileId).toBeNull()
    expect(item.uploadId).toBeNull()
    expect(item.progress).toBe(0)
  })

  it('leaves a permanent refusal alone', () => {
    const { items, retry } = useUploader()
    items.value = [failedItem({ errorRetryable: false })]

    retry('i1')

    expect(items.value[0]!.state).toBe('error')
  })

  it('keeps failures across a page load so they can be picked up later', () => {
    const { reportSkipped, problems } = useUploader()
    reportSkipped([
      { path: 'Photos/2026/a.jpg', reason: 'Not on this disk' },
      { path: 'Photos/.DS_Store', reason: 'System file — skipped on purpose', deliberate: true },
    ])

    // Both are worth explaining now…
    expect(problems.value).toHaveLength(2)
    // …but only the real loss is worth remembering tomorrow. A log that filled
    // up with .DS_Store would report problems after every clean upload.
    expect(loadFailureLog().map((e) => e.name)).toEqual(['Photos/2026/a.jpg'])
  })

  it('records one entry per file however many times it is retried', () => {
    const { reportSkipped } = useUploader()
    const entry = { path: 'a.jpg', reason: 'Could not be read' }
    reportSkipped([entry])
    reportSkipped([entry])

    expect(loadFailureLog()).toHaveLength(1)
  })

  it('forgets the list when the user dismisses it', () => {
    const { reportSkipped, clearProblems, problems } = useUploader()
    reportSkipped([{ path: 'a.jpg', reason: 'Could not be read' }])

    clearProblems()

    expect(problems.value).toHaveLength(0)
    expect(loadFailureLog()).toHaveLength(0)
  })
})
