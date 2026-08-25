import { PREVIEW_MAX_EDGE, THUMBNAILABLE_IMAGE, THUMBNAILABLE_VIDEO } from '~~/shared/constants'

export interface ThumbResult {
  blob: Blob | null
  width: number | null
  height: number | null
  durationSeconds: number | null
}

const EMPTY: ThumbResult = { blob: null, width: null, height: null, durationSeconds: null }

/**
 * Thumbnails are generated in the browser, before the upload is marked
 * complete. The browser already ships decoders for exactly the formats that
 * need a preview, so this costs no server CPU and needs no ffmpeg in the
 * deployment image.
 *
 * Always resolves — a codec the browser cannot decode (HEIC, HEVC-in-MOV) must
 * degrade to the file-type icon, never fail the upload.
 */
export async function generateThumbnail(file: File): Promise<ThumbResult> {
  try {
    if (THUMBNAILABLE_IMAGE.has(file.type)) return await imageThumb(file)
    if (THUMBNAILABLE_VIDEO.has(file.type)) return await videoThumb(file)
  } catch (err) {
    console.warn('[thumbnail] generation failed for', file.name, err)
  }
  return EMPTY
}

function scaleTo(w: number, h: number) {
  const s = Math.min(1, PREVIEW_MAX_EDGE / Math.max(w, h))
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) }
}

async function toWebp(canvas: OffscreenCanvas | HTMLCanvasElement): Promise<Blob> {
  if ('convertToBlob' in canvas) {
    return canvas.convertToBlob({ type: 'image/webp', quality: 0.8 })
  }
  return new Promise((resolve, reject) => {
    ;(canvas as HTMLCanvasElement).toBlob(
      (b) => (b ? resolve(b) : reject(new Error('toBlob returned null'))),
      'image/webp',
      0.8,
    )
  })
}

function makeCanvas(w: number, h: number) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h)
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

async function imageThumb(file: File): Promise<ThumbResult> {
  const bmp = await createImageBitmap(file)
  try {
    const { w, h } = scaleTo(bmp.width, bmp.height)
    const canvas = makeCanvas(w, h)
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D
    ctx.drawImage(bmp, 0, 0, w, h)
    return {
      blob: await toWebp(canvas),
      width: bmp.width,
      height: bmp.height,
      durationSeconds: null,
    }
  } finally {
    bmp.close()
  }
}

async function videoThumb(file: File): Promise<ThumbResult> {
  const url = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.src = url
  video.muted = true
  video.playsInline = true
  video.preload = 'metadata'

  try {
    await once(video, 'loadedmetadata')
    // Frame 0 is very often black or a fade-in, so seek a little way in.
    video.currentTime = Math.min(1, (video.duration || 1) * 0.1)
    await once(video, 'seeked')

    /*
     * Zero means there is no decodable video track — an audio-only `.mov`, or a
     * codec the browser only pretended to open. `scaleTo` would clamp that to a
     * 1×1 canvas and the upload would report `width: 0`, which the complete
     * endpoint used to reject outright: the bytes were in R2 and the row stayed
     * `pending` forever. No frame is the honest answer.
     */
    if (!video.videoWidth || !video.videoHeight) {
      return {
        ...EMPTY,
        durationSeconds: Number.isFinite(video.duration) ? video.duration : null,
      }
    }

    const { w, h } = scaleTo(video.videoWidth, video.videoHeight)
    const canvas = makeCanvas(w, h)
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D
    ctx.drawImage(video, 0, 0, w, h)

    return {
      blob: await toWebp(canvas),
      width: video.videoWidth,
      height: video.videoHeight,
      durationSeconds: Number.isFinite(video.duration) ? video.duration : null,
    }
  } finally {
    URL.revokeObjectURL(url)
    video.src = ''
  }
}

function once(el: HTMLMediaElement, ev: string, timeoutMs = 15_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (fn: () => void) => {
      el.removeEventListener(ev, ok)
      el.removeEventListener('error', bad)
      clearTimeout(timer)
      fn()
    }
    const ok = () => done(resolve)
    const bad = () => done(() => reject(new Error(`${ev} failed`)))
    const timer = setTimeout(() => done(() => reject(new Error(`${ev} timed out`))), timeoutMs)
    el.addEventListener(ev, ok, { once: true })
    el.addEventListener('error', bad, { once: true })
  })
}
