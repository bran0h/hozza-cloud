/** Shared between the Nuxt app and the Nitro server. */

export const PREVIEW_MAX_EDGE = 480

/** Longest a presigned URL stays valid, in seconds. */
export const PRESIGN_TTL = {
  upload: 15 * 60,
  original: 5 * 60,
  preview: 60 * 60,
  icon: 24 * 60 * 60,
} as const

/**
 * Content types we are willing to let a browser render inline.
 *
 * Everything else is served with `Content-Disposition: attachment`. This is the
 * whole reason the list exists: serving a user-uploaded SVG or HTML file inline
 * from a domain you control is stored XSS — the file runs script in your origin.
 */
export const INLINE_SAFE_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'video/mp4',
  'video/webm',
  /*
   * .mov — already thumbnailable, so the browser was decoding it while the
   * download header stopped it playing. Without this the URL endpoint answers
   * `Content-Disposition: attachment` and a <video> element gets a download
   * instead of a stream, which is why .mov looked unsupported.
   *
   * Inline-safe is about execution, not about codecs: QuickTime is a media
   * container, it runs nothing.
   */
  'video/quicktime',
  'video/ogg',
  'audio/mpeg',
  'audio/ogg',
  'audio/wav',
  'audio/mp4',
  'application/pdf',
  'text/plain',
])

/** Types the browser can decode well enough to produce a thumbnail from. */
export const THUMBNAILABLE_IMAGE = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
])
export const THUMBNAILABLE_VIDEO = new Set(['video/mp4', 'video/webm', 'video/quicktime'])

export function isThumbnailable(mime: string): boolean {
  return THUMBNAILABLE_IMAGE.has(mime) || THUMBNAILABLE_VIDEO.has(mime)
}

/** Extensions that must never be trusted with their claimed content type. */
const EXT_MIME_HINTS: Record<string, string> = {
  svg: 'image/svg+xml',
  html: 'text/html',
  htm: 'text/html',
  xhtml: 'application/xhtml+xml',
}

export function extensionOf(name: string): string | null {
  const m = /\.([A-Za-z0-9]{1,12})$/.exec(name)
  return m ? m[1]!.toLowerCase() : null
}

/**
 * A client can claim any content type it likes. Where the extension implies
 * something scriptable, the extension wins — otherwise `evil.svg` uploaded as
 * `image/png` would come back out inline.
 */
export function resolveMimeType(name: string, claimed: string): string {
  const ext = extensionOf(name)
  if (ext && EXT_MIME_HINTS[ext]) return EXT_MIME_HINTS[ext]
  return claimed || 'application/octet-stream'
}

export function isInlineSafe(mime: string): boolean {
  return INLINE_SAFE_MIME.has(mime)
}

export const MAX_FILE_NAME_LENGTH = 255

/**
 * How a file should be shown in the in-app viewer.
 *
 * Derived from the MIME type we resolved at upload (never the extension alone),
 * and deliberately narrower than "what the browser might manage": anything not
 * on this list is offered as a download instead of handed to an <iframe> and
 * hoped for. `isInlineSafe` is the security gate — this is the display choice.
 */
export type ViewerKind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'none'

export function viewerKindFor(mime: string): ViewerKind {
  const m = (mime || '').toLowerCase()

  // Only what the browser decodes natively. A TIFF is an image by MIME and a
  // broken image icon in practice.
  if (['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif'].includes(m))
    return 'image'
  // SVG is an image the browser will happily execute, so it is never inlined
  // here — the sanitizer exists for icons we control, not for user uploads.
  /*
   * QuickTime is a container: Chrome and Safari play the H.264 that is almost
   * always inside one, Firefox often does not. Worth offering rather than
   * refusing — the viewer falls back to a download if the element reports it
   * cannot decode, so the failure mode is a button rather than a black box.
   */
  if (['video/mp4', 'video/webm', 'video/quicktime', 'video/ogg'].includes(m)) return 'video'
  if (['audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/mp4', 'audio/flac'].includes(m))
    return 'audio'
  if (m === 'application/pdf') return 'pdf'
  if (m === 'text/plain') return 'text'
  return 'none'
}
