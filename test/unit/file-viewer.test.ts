import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import FileViewer from '~/components/viewer/FileViewer.vue'
import { INLINE_SAFE_MIME, viewerKindFor } from '~~/shared/constants'

/**
 * The viewer chooses an element per file type. Choosing wrong means either a
 * broken-image icon (an unrenderable type handed to <img>) or, worse, handing a
 * user-uploaded document to something that executes it.
 */
const file = (over: Partial<{ id: string; name: string; mime_type: string }> = {}) => ({
  id: 'f1',
  name: 'thing',
  mime_type: 'image/png',
  size_bytes: 2048,
  ...over,
})

function open(files: ReturnType<typeof file>[], index: number | null = 0) {
  document.body.innerHTML = ''
  const wrapper = mount(FileViewer, {
    props: { files, index, srcFor: (f: any) => `/api/files/${f.id}/url` },
    attachTo: document.body,
  })
  return { wrapper, html: () => document.body.innerHTML }
}

describe('viewerKindFor', () => {
  it('picks a viewer for what browsers actually decode', () => {
    expect(viewerKindFor('image/png')).toBe('image')
    expect(viewerKindFor('video/mp4')).toBe('video')
    expect(viewerKindFor('audio/mpeg')).toBe('audio')
    expect(viewerKindFor('application/pdf')).toBe('pdf')
    expect(viewerKindFor('text/plain')).toBe('text')
  })

  it('plays a .mov, which is a container full of H.264 more often than not', () => {
    // It was already thumbnailable — the browser was decoding it while the
    // download header stopped it playing.
    expect(viewerKindFor('video/quicktime')).toBe('video')
  })

  it('refuses to inline an SVG', () => {
    // An SVG is a document the browser will execute. The icon sanitizer exists
    // for files we control; a user upload is not one of those.
    expect(viewerKindFor('image/svg+xml')).toBe('none')
  })

  it('does not pretend to render formats browsers cannot', () => {
    // image/* is not a promise: these render as a broken icon.
    expect(viewerKindFor('image/tiff')).toBe('none')
    expect(viewerKindFor('image/vnd.adobe.photoshop')).toBe('none')
    expect(viewerKindFor('application/zip')).toBe('none')
    expect(viewerKindFor('')).toBe('none')
  })
})

describe('the viewer and the download headers agree', () => {
  it('serves every viewable type inline', () => {
    /*
     * The exact bug .mov hit: `viewerKindFor` said "video", but the type was
     * missing from INLINE_SAFE_MIME, so /url answered with
     * `Content-Disposition: attachment` and the <video> element downloaded the
     * file instead of streaming it. Nothing errored — it just did not play.
     */
    const playable = [
      'image/jpeg',
      'image/png',
      'image/gif',
      'image/webp',
      'image/avif',
      'video/mp4',
      'video/webm',
      'video/quicktime',
      'video/ogg',
      'audio/mpeg',
      'audio/ogg',
      'audio/wav',
      'audio/mp4',
      'application/pdf',
      'text/plain',
    ]

    const mismatched = playable
      .filter((m) => viewerKindFor(m) !== 'none')
      .filter((m) => !INLINE_SAFE_MIME.has(m))

    expect(mismatched, 'viewable but sent as a download').toEqual([])
  })
})

describe('FileViewer', () => {
  it('renders nothing while closed', () => {
    // attachTo leaves the mount root behind; what matters is that no overlay
    // was teleported into the body.
    const { html } = open([file()], null)
    expect(html()).not.toContain('role="dialog"')
  })

  it('shows an image in an img element', () => {
    const { html } = open([file({ mime_type: 'image/png' })])
    expect(html()).toContain('<img')
    expect(html()).toContain('/api/files/f1/url')
  })

  it('shows a video in a video element, not an img', () => {
    const { html } = open([file({ mime_type: 'video/mp4' })])
    expect(html()).toContain('<video')
    expect(html()).not.toContain('<img src="/api/files/f1/url"')
  })

  it('falls back to a download when the browser cannot decode it', async () => {
    // Firefox and a .mov, for instance. A black rectangle is worse than a
    // button that works.
    const { wrapper, html } = open([file({ mime_type: 'video/quicktime', name: 'clip.mov' })])
    expect(html()).toContain('<video')

    // Teleported to body, so it is not in the wrapper's own tree.
    document.querySelector('video')!.dispatchEvent(new Event('error'))
    await wrapper.vm.$nextTick()
    expect(document.body.innerHTML).toContain('cannot play')
    expect(document.body.innerHTML).not.toContain('<video')
  })

  it('offers a download for anything it cannot show', () => {
    const { html } = open([file({ mime_type: 'application/zip', name: 'x.zip' })])
    expect(html()).toContain('cannot be shown')
    expect(html()).not.toContain('<iframe')
  })

  it('steps between files and stops at the ends', async () => {
    const files = [file({ id: 'a' }), file({ id: 'b' })]
    const { wrapper } = open(files, 0)

    // No previous at the start, next available.
    expect(document.body.innerHTML).not.toContain('aria-label="Previous"')
    expect(document.body.innerHTML).toContain('aria-label="Next"')

    await wrapper.setProps({ index: 1 })
    expect(document.body.innerHTML).toContain('aria-label="Previous"')
    expect(document.body.innerHTML).not.toContain('aria-label="Next"')
  })

  it('says where you are in a multi-file folder', () => {
    const { html } = open([file({ id: 'a' }), file({ id: 'b' })], 1)
    expect(html()).toContain('2 of 2')
  })

  it('closes on Escape', async () => {
    const { wrapper } = open([file()], 0)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('update:index')?.at(-1)).toEqual([null])
  })

  it('walks the folder with arrow keys', async () => {
    const { wrapper } = open([file({ id: 'a' }), file({ id: 'b' })], 0)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('update:index')?.at(-1)).toEqual([1])
  })

  it('does not run past the last file', async () => {
    const { wrapper } = open([file({ id: 'a' })], 0)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('update:index')).toBeUndefined()
  })
})
