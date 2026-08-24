import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import FileViewer from '~/components/viewer/FileViewer.vue'
import {
  INLINE_SAFE_MIME,
  effectiveMimeType,
  isInlineSafe,
  resolveMimeType,
  viewerKindFor,
} from '~~/shared/constants'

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

  it('previews an SVG without ever letting it be navigated to', () => {
    /*
     * The distinction is the whole point. In an <img> an SVG is a passive
     * image and no browser runs script in it — safe to preview. Navigated to
     * directly it is a document, and script in it would run with our origin's
     * cookies — so it must stay out of INLINE_SAFE_MIME and keep its
     * attachment disposition.
     */
    expect(viewerKindFor('image/svg+xml')).toBe('image')
    expect(INLINE_SAFE_MIME.has('image/svg+xml')).toBe(false)
  })

  it('previews an .ico, which cannot script at all', () => {
    expect(viewerKindFor('image/x-icon')).toBe('image')
    expect(viewerKindFor('image/vnd.microsoft.icon')).toBe('image')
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
      'image/x-icon',
      'image/vnd.microsoft.icon',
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

    /*
     * SVG is the one deliberate exception, and it is not in `playable` above
     * for that reason: previewable in an <img>, never inline for navigation.
     * If it ever appears in INLINE_SAFE_MIME, that is a stored-XSS hole.
     */
    expect(INLINE_SAFE_MIME.has('image/svg+xml')).toBe(false)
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

/**
 * Some file pickers hand over a `.mov` (and other media) with no content type
 * at all, which stored a perfectly playable video as `application/octet-stream`:
 * no thumbnail, and the viewer offering a download instead of playing it.
 */
describe('uninformative content types', () => {
  it('fills in a missing type from the extension at upload', () => {
    expect(resolveMimeType('clip.mov', '')).toBe('video/quicktime')
    expect(resolveMimeType('clip.mov', 'application/octet-stream')).toBe('video/quicktime')
    expect(resolveMimeType('song.mp3', 'binary/octet-stream')).toBe('audio/mpeg')
  })

  it('never overrides a content type the browser did give', () => {
    // Only a blank is filled in — a real answer is left alone.
    expect(resolveMimeType('clip.mov', 'video/mp4')).toBe('video/mp4')
    expect(resolveMimeType('photo.png', 'image/webp')).toBe('image/webp')
  })

  it('still forces the scriptable extensions, whatever is claimed', () => {
    // The security rule outranks the convenience one.
    expect(resolveMimeType('evil.svg', 'image/png')).toBe('image/svg+xml')
    expect(resolveMimeType('evil.html', 'application/octet-stream')).toBe('text/html')
  })

  it('plays files already stored as an unknown blob', () => {
    // Rows written before the fix, which nobody should have to re-upload.
    expect(viewerKindFor('application/octet-stream', 'mov')).toBe('video')
    expect(viewerKindFor('application/octet-stream', 'mp3')).toBe('audio')
    expect(viewerKindFor('application/octet-stream', 'pdf')).toBe('pdf')
    // And an extension that means nothing stays unviewable.
    expect(viewerKindFor('application/octet-stream', 'bin')).toBe('none')
    expect(viewerKindFor('application/octet-stream', null)).toBe('none')
  })

  it('serves those inline, or the viewer gets a download instead of a stream', () => {
    expect(isInlineSafe(effectiveMimeType('application/octet-stream', 'mov'))).toBe(true)
  })
})
