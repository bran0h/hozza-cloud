/**
 * Reads DateTimeOriginal out of a JPEG or TIFF.
 *
 * Hand-rolled rather than a dependency: this needs exactly one tag out of one
 * IFD, and an EXIF library is tens of kilobytes shipped to the browser to parse
 * hundreds of tags nobody asks for.
 *
 * Only the head of the file is needed — EXIF lives in the APP1 segment right
 * after the JPEG marker — so the caller can pass the first 128 KB rather than a
 * whole 40 MB photograph.
 */

/** EXIF tag 0x9003, the moment the shutter fired. */
const DATE_TIME_ORIGINAL = 0x9003
/** 0x0132, when the file was last written. A weaker answer, but an answer. */
const DATE_TIME = 0x0132

export function readExifDate(bytes: Uint8Array): Date | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  const tiffStart = findTiffHeader(view)
  if (tiffStart === null) return null

  try {
    return parseTiff(view, tiffStart)
  } catch {
    // Truncated or malformed: a missing date is not worth an exception.
    return null
  }
}

/** Locates the TIFF header, either inside a JPEG's APP1 or at the very start. */
function findTiffHeader(view: DataView): number | null {
  // A bare TIFF starts with the byte-order mark itself.
  if (view.byteLength >= 4) {
    const first = view.getUint16(0)
    if (first === 0x4949 || first === 0x4d4d) return 0
    if (first !== 0xffd8) return null // not a JPEG either
  } else {
    return null
  }

  // Walk the JPEG segments looking for APP1/Exif.
  let offset = 2
  while (offset + 4 <= view.byteLength) {
    if (view.getUint8(offset) !== 0xff) return null
    const marker = view.getUint8(offset + 1)
    const length = view.getUint16(offset + 2)

    if (marker === 0xe1) {
      // "Exif\0\0" then the TIFF header.
      const exifStart = offset + 4
      if (exifStart + 6 > view.byteLength) return null
      const tag = view.getUint32(exifStart)
      if (tag === 0x45786966) return exifStart + 6
    }

    // 0xda is start-of-scan: image data from here on, no more metadata.
    if (marker === 0xda) return null
    offset += 2 + length
  }
  return null
}

function parseTiff(view: DataView, start: number): Date | null {
  const little = view.getUint16(start) === 0x4949
  const u16 = (at: number) => view.getUint16(at, little)
  const u32 = (at: number) => view.getUint32(at, little)

  const ifd0 = start + u32(start + 4)
  const found = readIfd(view, start, ifd0, u16, u32)
  return found
}

function readIfd(
  view: DataView,
  base: number,
  ifd: number,
  u16: (at: number) => number,
  u32: (at: number) => number,
): Date | null {
  if (ifd + 2 > view.byteLength) return null

  const count = u16(ifd)
  let fallback: Date | null = null

  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12
    if (entry + 12 > view.byteLength) break

    const tag = u16(entry)

    // 0x8769 points at the Exif sub-IFD, which is where DateTimeOriginal lives.
    if (tag === 0x8769) {
      const sub = readIfd(view, base, base + u32(entry + 8), u16, u32)
      if (sub) return sub
      continue
    }

    if (tag !== DATE_TIME_ORIGINAL && tag !== DATE_TIME) continue

    const length = u32(entry + 4)
    // An ASCII value longer than four bytes is stored elsewhere and pointed at.
    const valueAt = length > 4 ? base + u32(entry + 8) : entry + 8
    const parsed = parseExifTimestamp(view, valueAt, length)
    if (!parsed) continue

    if (tag === DATE_TIME_ORIGINAL) return parsed
    fallback ??= parsed
  }

  return fallback
}

/** EXIF writes "YYYY:MM:DD HH:MM:SS", which Date cannot parse as-is. */
function parseExifTimestamp(view: DataView, at: number, length: number): Date | null {
  if (at + length > view.byteLength) return null

  let text = ''
  for (let i = 0; i < length; i++) {
    const c = view.getUint8(at + i)
    if (c === 0) break
    text += String.fromCharCode(c)
  }

  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(text.trim())
  if (!m) return null

  const [, y, mo, d, h, mi, s] = m.map(Number) as unknown as number[]

  /*
   * EXIF timestamps carry no zone. Treated as UTC deliberately: a camera clock
   * is local time with no way to know which local, and inventing the viewer's
   * offset would move every photograph when they travel. The date is what the
   * timeline groups by, and midday shots do not change day either way.
   */
  const date = new Date(Date.UTC(y!, mo! - 1, d!, h!, mi!, s!))

  // A camera with a dead battery reports 1980; treat the implausible as absent.
  const year = date.getUTCFullYear()
  if (year < 1990 || date.getTime() > Date.now() + 86_400_000) return null

  return date
}
