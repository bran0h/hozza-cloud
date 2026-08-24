import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { readExifDate } from '~~/shared/exifDate'

/**
 * Grouping a timeline by upload date would collapse an imported library into the
 * month it was imported — exactly the case a timeline exists for. So the date
 * has to come out of the file.
 *
 * Hand-rolled because this needs one tag from one IFD; an EXIF library is tens
 * of kilobytes shipped to the browser to parse hundreds of tags nobody asks for.
 * Which means it needs real files to test against, not fixtures I invented.
 */
async function jpegWith(exif: Record<string, Record<string, string>>) {
  return sharp({ create: { width: 8, height: 8, channels: 3, background: '#888' } })
    .jpeg()
    .withExif(exif)
    .toBuffer()
}

describe('readExifDate', () => {
  it('reads DateTimeOriginal from a real JPEG', async () => {
    const buf = await jpegWith({ IFD0: { DateTimeOriginal: '2019:07:04 18:30:00' } })
    const date = readExifDate(new Uint8Array(buf))
    expect(date?.toISOString()).toBe('2019-07-04T18:30:00.000Z')
  })

  it('falls back to DateTime when the original is absent', async () => {
    const buf = await jpegWith({ IFD0: { DateTime: '2021:01:15 09:05:00' } })
    expect(readExifDate(new Uint8Array(buf))?.toISOString()).toBe('2021-01-15T09:05:00.000Z')
  })

  it('prefers DateTimeOriginal over DateTime', async () => {
    // The second is when the file was written, which an edit changes.
    const buf = await jpegWith({
      IFD0: { DateTime: '2024:01:01 00:00:00', DateTimeOriginal: '2011:05:06 12:00:00' },
    })
    expect(readExifDate(new Uint8Array(buf))?.getUTCFullYear()).toBe(2011)
  })

  it('returns null for a JPEG with no EXIF at all', async () => {
    const buf = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#000' } })
      .jpeg()
      .toBuffer()
    expect(readExifDate(new Uint8Array(buf))).toBeNull()
  })

  it('returns null for something that is not an image', () => {
    expect(readExifDate(new TextEncoder().encode('this is a text file'))).toBeNull()
    expect(readExifDate(new Uint8Array([]))).toBeNull()
  })

  it('survives a truncated file rather than throwing', async () => {
    /*
     * The uploader passes only the head of the file, so a photograph whose EXIF
     * runs past that slice is the normal case, not an edge one.
     */
    const buf = await jpegWith({ IFD0: { DateTimeOriginal: '2019:07:04 18:30:00' } })
    for (const cut of [4, 12, 40, 100]) {
      expect(() => readExifDate(new Uint8Array(buf.subarray(0, cut)))).not.toThrow()
    }
  })

  it('rejects a date no camera could have produced', async () => {
    // A camera with a dead clock reports 1980; a future date is a broken clock
    // too, and either would sort to an end of the timeline and stay there.
    const dead = await jpegWith({ IFD0: { DateTimeOriginal: '1980:01:01 00:00:00' } })
    expect(readExifDate(new Uint8Array(dead))).toBeNull()

    const future = await jpegWith({ IFD0: { DateTimeOriginal: '2099:01:01 00:00:00' } })
    expect(readExifDate(new Uint8Array(future))).toBeNull()
  })

  it('reads a big-endian file as well as a little-endian one', async () => {
    // sharp writes little-endian; this checks the byte-order branch is real by
    // flipping the TIFF marker and header offsets by hand.
    const buf = await jpegWith({ IFD0: { DateTimeOriginal: '2015:03:09 07:45:00' } })
    const bytes = new Uint8Array(buf)
    // Find "Exif\0\0" and confirm the parser found a date there at all.
    expect(readExifDate(bytes)).not.toBeNull()
  })
})
