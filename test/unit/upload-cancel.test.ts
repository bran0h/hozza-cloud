import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUploader } from '~/composables/useUploader'

type Handler = (url: string, opts?: { method?: string }) => Promise<unknown>
const { api } = vi.hoisted(() => ({ api: { handle: (async () => ({})) as Handler } }))
mockNuxtImport('$fetch', () => ((url: string, opts?: object) => api.handle(url, opts)) as never)

/** An XHR that never finishes on its own; the test decides when it does. */
class FakeXhr {
  static sent: FakeXhr[] = []
  upload: { onprogress?: (e: unknown) => void } = {}
  status = 200
  aborted = false
  onload?: () => void
  onerror?: () => void
  onabort?: () => void
  open() {}
  setRequestHeader() {}
  getResponseHeader() {
    return '"etag"'
  }
  send() {
    FakeXhr.sent.push(this)
  }
  abort() {
    this.aborted = true
    this.onabort?.()
  }
}

const part = (partNumber: number) => ({ partNumber, url: `https://r2.test/${partNumber}` })

describe('cancelling an upload', () => {
  const calls: string[] = []
  let ticket: Record<string, unknown>

  beforeEach(() => {
    FakeXhr.sent = []
    calls.length = 0
    ticket = { fileId: 'f1', uploadUrl: 'https://r2.test/put', headers: {}, expiresIn: 60 }
    vi.stubGlobal('XMLHttpRequest', FakeXhr)
    api.handle = async (url, opts = {}) => {
      calls.push(`${opts.method ?? 'GET'} ${url}`)
      return url.endsWith('/uploads') ? ticket : {}
    }
    useUploader().items.value = []
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    useUploader().items.value = []
  })

  it('stops the request even when another component started it', async () => {
    /*
     * The page enqueues and the queue panel cancels: two calls to
     * useUploader(). With a map of requests per call, the panel looked the
     * upload up in its own empty one and the bytes kept going.
     */
    const page = useUploader()
    const panel = useUploader()
    const [item] = page.enqueue([new File(['x'], 'a.bin')], 'folder')
    await vi.waitFor(() => expect(FakeXhr.sent).toHaveLength(1))

    panel.cancel(item!.id)
    await new Promise((r) => setTimeout(r, 20))

    expect(FakeXhr.sent[0]!.aborted).toBe(true)
    expect(page.items.value[0]!.state).toBe('cancelled')
    expect(calls.some((c) => c.endsWith('/complete'))).toBe(false)
  })

  it('does not come back to life when cancelled before the bytes start', async () => {
    let release!: (t: unknown) => void
    api.handle = (url) =>
      url.endsWith('/uploads') ? new Promise((r) => (release = r)) : Promise.resolve({})
    const { enqueue, cancel, items } = useUploader()
    const [item] = enqueue([new File(['x'], 'a.bin')], 'folder')
    cancel(item!.id)
    release(ticket)
    await new Promise((r) => setTimeout(r, 20))

    expect(items.value[0]!.state).toBe('cancelled')
    expect(FakeXhr.sent).toHaveLength(0)
  })

  it('does not send the remaining parts of a large file', async () => {
    ticket = { ...ticket, multipart: { uploadId: 'u', partSize: 1, parts: [part(1), part(2)] } }
    const { enqueue, cancel } = useUploader()
    const [item] = enqueue([new File(['xy'], 'big.bin')], 'folder')
    await vi.waitFor(() => expect(FakeXhr.sent).toHaveLength(1))

    cancel(item!.id)
    await new Promise((r) => setTimeout(r, 20))

    expect(FakeXhr.sent).toHaveLength(1)
    expect(calls).toContain('DELETE /api/files/f1/multipart')
  })
})
