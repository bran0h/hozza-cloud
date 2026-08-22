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
