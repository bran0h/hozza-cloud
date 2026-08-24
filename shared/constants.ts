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
  // An .ico cannot script, so opening one directly is harmless. SVG is
  // deliberately absent — see VIEWABLE_IMAGE below.
  'image/x-icon',
  'image/vnd.microsoft.icon',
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
/**
 * Types to derive from the extension when the browser did not name one.
 *
 * Unlike EXT_MIME_HINTS these do *not* override a real answer — they only fill
 * in a blank. A `.mov` picked from some file managers arrives as
 * `application/octet-stream`, which stored a perfectly playable video as an
 * unknown blob: no thumbnail, and the viewer offered a download instead of
 * playing it.
 */
const EXT_MIME_FALLBACKS: Record<string, string> = {
  mov: 'video/quicktime',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  flac: 'audio/flac',
  oga: 'audio/ogg',
  ogg: 'audio/ogg',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/vnd.microsoft.icon',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/plain',
  log: 'text/plain',
  csv: 'text/plain',
}

/** A content type that says nothing, and should not block a better guess. */
const UNINFORMATIVE = new Set(['', 'application/octet-stream', 'binary/octet-stream'])

export function resolveMimeType(name: string, claimed: string): string {
  const ext = extensionOf(name)
  if (ext && EXT_MIME_HINTS[ext]) return EXT_MIME_HINTS[ext]

  const given = (claimed || '').toLowerCase()
  if (UNINFORMATIVE.has(given) && ext && EXT_MIME_FALLBACKS[ext]) return EXT_MIME_FALLBACKS[ext]

  return claimed || 'application/octet-stream'
}

/**
 * The type to treat a file as, for files already stored with a useless one.
 *
 * The upload path fills these in now, but rows written before that keep their
 * `application/octet-stream`, and re-uploading a video to make it playable is
 * not a reasonable thing to ask of anyone.
 */
export function effectiveMimeType(mime: string, extension?: string | null): string {
  const given = (mime || '').toLowerCase()
  if (!UNINFORMATIVE.has(given)) return given
  const ext = extension?.toLowerCase()
  return (ext && EXT_MIME_FALLBACKS[ext]) || given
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

/**
 * Image types the viewer will put in an `<img>`.
 *
 * Only what browsers decode natively — a TIFF is an image by MIME and a broken
 * image icon in practice.
 *
 * **SVG is here but deliberately NOT in `INLINE_SAFE_MIME`, and the difference
 * is the whole point.** An SVG is a document that can carry script, so:
 *
 *  - in an `<img>` it is a passive image. No browser runs script in that
 *    context, which is what makes previewing one safe.
 *  - navigated to directly it *is* a document, and script in it would run with
 *    our origin's cookies. That path keeps its `attachment` disposition, so the
 *    browser downloads it instead of rendering it.
 *
 * Previewable, never navigable.
 */
export const VIEWABLE_IMAGE = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/svg+xml',
  'image/x-icon',
  'image/vnd.microsoft.icon',
])

export function viewerKindFor(mime: string, extension?: string | null): ViewerKind {
  // Falls back to the extension for anything stored as an unknown blob.
  const m = effectiveMimeType(mime, extension)

  if (VIEWABLE_IMAGE.has(m)) return 'image'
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

/**
 * The folder accent palette.
 *
 * A fixed set rather than free-form hex: an arbitrary colour picked in light
 * mode is unreadable in dark mode as often as not, and a drive where every
 * folder is a slightly different blue communicates nothing. These are mid-tones
 * that hold up against both backgrounds.
 *
 * Stored as the key, never the hex — so the palette can be retuned later
 * without rewriting every row.
 */
export const FOLDER_COLORS = {
  red: '#ef4444',
  amber: '#f59e0b',
  green: '#22c55e',
  teal: '#14b8a6',
  blue: '#3b82f6',
  violet: '#8b5cf6',
  pink: '#ec4899',
  slate: '#64748b',
} as const

export type FolderColor = keyof typeof FOLDER_COLORS

export const FOLDER_COLOR_KEYS = Object.keys(FOLDER_COLORS) as FolderColor[]

export function isFolderColor(value: unknown): value is FolderColor {
  return typeof value === 'string' && value in FOLDER_COLORS
}

/** The hex for a stored key, or null for "no accent". */
export function folderColorHex(value: unknown): string | null {
  return isFolderColor(value) ? FOLDER_COLORS[value] : null
}
