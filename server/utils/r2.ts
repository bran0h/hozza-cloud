import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { Readable } from 'node:stream'

let client: S3Client | null = null

export function r2(): S3Client {
  if (client) return client

  const { r2: cfg } = useRuntimeConfig()
  if (!cfg.accountId || !cfg.accessKeyId || !cfg.secretAccessKey || !cfg.bucket) {
    throw createError({ statusCode: 500, message: 'R2 is not configured — see .env.example' })
  }

  client = new S3Client({
    // "auto" is required by the SDK and ignored by R2.
    region: 'auto',
    endpoint: cfg.endpoint || `https://${cfg.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    // MinIO (used in tests) needs path-style; R2 accepts it too.
    forcePathStyle: Boolean(cfg.endpoint),
  })
  return client
}

function bucket(): string {
  return useRuntimeConfig().r2.bucket
}

/**
 * Keys are derived from the file id, never stored. A rename or move is then a
 * pure metadata update and the key cannot drift out of sync with the row.
 */
export const keyFor = {
  original: (fileId: string) => `files/${fileId}/original`,
  thumb: (fileId: string) => `files/${fileId}/thumb.webp`,
  icon: (iconId: string) => `icons/${iconId}.svg`,
}

/**
 * `signableHeaders` is load-bearing. By default the presigner signs only `host`
 * plus whatever it hoists — verified against S3: without it the SignedHeaders
 * list comes back as `content-length;host` and the client can store the object
 * under any content type it likes. Naming both explicitly means R2 rejects a
 * PUT whose size or type differs from what was authorised, so a client cannot
 * reserve a 1 MB image slot and then push 5 GB of something else.
 */
export async function presignPut(opts: {
  key: string
  contentType: string
  contentLength: number
  expiresIn: number
}) {
  const cmd = new PutObjectCommand({
    Bucket: bucket(),
    Key: opts.key,
    ContentType: opts.contentType,
    ContentLength: opts.contentLength,
  })
  return getSignedUrl(r2(), cmd, {
    expiresIn: opts.expiresIn,
    signableHeaders: new Set(['content-type', 'content-length']),
  })
}

/**
 * `ResponseContentType` is always set by callers rather than trusting whatever
 * type the object was stored with — the stored value is client-controlled on
 * anything uploaded before the signing fix, and overriding it here is what
 * makes the inline/attachment decision actually stick.
 */
export async function presignGet(opts: {
  key: string
  expiresIn: number
  /** Filename shown to the user; also forces a download when `attachment`. */
  fileName?: string
  disposition?: 'inline' | 'attachment'
  contentType?: string
}) {
  const cmd = new GetObjectCommand({
    Bucket: bucket(),
    Key: opts.key,
    ...(opts.disposition && {
      ResponseContentDisposition: contentDisposition(opts.disposition, opts.fileName),
    }),
    ...(opts.contentType && { ResponseContentType: opts.contentType }),
  })
  return getSignedUrl(r2(), cmd, { expiresIn: opts.expiresIn })
}

/** RFC 5987 encoding so non-ASCII filenames survive the header. */
export function contentDisposition(kind: 'inline' | 'attachment', name?: string): string {
  if (!name) return kind
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

/** Returns null when the object is absent. */
export async function headObject(key: string) {
  try {
    const out = await r2().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }))
    return {
      size: Number(out.ContentLength ?? 0),
      contentType: out.ContentType ?? null,
      /*
       * For a single-part upload this is the MD5 of the content, which is a
       * free integrity check — the browser has no streaming digest, so hashing
       * a multi-gigabyte file client-side is not an option.
       *
       * For a multipart upload it is `<hash>-<partCount>` instead: still a
       * stable identifier for that object, but not a hash of the bytes, so it
       * must not be presented as one.
       */
      etag: out.ETag?.replace(/^"|"$/g, '') ?? null,
    }
  } catch (err: any) {
    if (err?.$metadata?.httpStatusCode === 404 || err?.name === 'NotFound') return null
    throw err
  }
}

export async function deleteObject(key: string) {
  await r2().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }))
}

/**
 * Uploads a small object directly from the server.
 *
 * File uploads are presigned so the bytes never touch us, but an admin-uploaded
 * icon has to be sanitised before it is stored — which means we must be the one
 * holding it. Only ever used for content we generated or cleaned ourselves.
 */
export async function putObject(key: string, body: string | Uint8Array, contentType: string) {
  await r2().send(
    new PutObjectCommand({
      Bucket: bucket(),
      Key: key,
      Body: body,
      ContentType: contentType,
      CacheControl: 'public, max-age=31536000, immutable',
    }),
  )
}

/** Reads a small object back as text. Returns null when it is not there. */
export async function getObjectText(key: string): Promise<string | null> {
  try {
    const out = await r2().send(new GetObjectCommand({ Bucket: bucket(), Key: key }))
    return (await out.Body?.transformToString()) ?? null
  } catch (err: any) {
    const status = err?.$metadata?.httpStatusCode
    if (status === 404 || err?.name === 'NoSuchKey') return null
    throw err
  }
}

/**
 * Multipart upload, for files too large to push in one PUT.
 *
 * Above roughly 100 MB a single PUT is a single point of failure: one dropped
 * connection at 90% means starting over, and there is no progress granularity
 * to resume from. Multipart splits it, so a failure costs one part.
 */

/** 64 MB parts: 80 of them covers the 5 GB ceiling, and S3 allows 10,000. */
export const MULTIPART_PART_SIZE = 64 * 1024 * 1024

/** S3's own limit. A part count above this cannot be completed at all. */
const MAX_PARTS = 10_000

export function partCountFor(sizeBytes: number, partSize = MULTIPART_PART_SIZE): number {
  return Math.max(1, Math.ceil(sizeBytes / partSize))
}

export async function createMultipartUpload(key: string, contentType: string): Promise<string> {
  const out = await r2().send(
    new CreateMultipartUploadCommand({ Bucket: bucket(), Key: key, ContentType: contentType }),
  )
  if (!out.UploadId) {
    throw createError({ statusCode: 502, message: 'Storage did not start the upload' })
  }
  return out.UploadId
}

/**
 * One presigned PUT per part.
 *
 * `signableHeaders` is deliberately absent here, unlike presignPut: a part
 * carries no content type of its own, and the object's type was fixed when the
 * upload was created. Size is not signed either — the client decides how the
 * file divides, and the parts are reassembled under a key it cannot choose.
 */
export async function presignUploadParts(opts: {
  key: string
  uploadId: string
  partCount: number
  expiresIn: number
}): Promise<Array<{ partNumber: number; url: string }>> {
  if (opts.partCount < 1 || opts.partCount > MAX_PARTS) {
    throw createError({ statusCode: 400, message: 'That file needs too many parts to upload' })
  }

  return Promise.all(
    Array.from({ length: opts.partCount }, async (_, i) => {
      const partNumber = i + 1
      const cmd = new UploadPartCommand({
        Bucket: bucket(),
        Key: opts.key,
        UploadId: opts.uploadId,
        PartNumber: partNumber,
      })
      return {
        partNumber,
        url: await getSignedUrl(r2(), cmd, { expiresIn: opts.expiresIn }),
      }
    }),
  )
}

export async function completeMultipartUpload(
  key: string,
  uploadId: string,
  parts: Array<{ partNumber: number; etag: string }>,
) {
  await r2().send(
    new CompleteMultipartUploadCommand({
      Bucket: bucket(),
      Key: key,
      UploadId: uploadId,
      MultipartUpload: {
        // S3 requires ascending part numbers; a client that reports them out of
        // order gets a 400 from R2 rather than a corrupt object.
        Parts: [...parts]
          .sort((a, b) => a.partNumber - b.partNumber)
          .map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })),
      },
    }),
  )
}

/**
 * Abandons an upload and releases the parts already stored.
 *
 * Without this a cancelled 4 GB upload keeps paying for whatever landed. The
 * bucket lifecycle rule (§6.4) is the backstop for the ones we never hear about.
 */
export async function abortMultipartUpload(key: string, uploadId: string) {
  try {
    await r2().send(
      new AbortMultipartUploadCommand({ Bucket: bucket(), Key: key, UploadId: uploadId }),
    )
  } catch (err) {
    // Best effort: the lifecycle rule will collect it.
    console.warn('[r2] could not abort multipart upload', uploadId, err)
  }
}

/** Reads a small object back as bytes. Returns null when it is not there. */
export async function getObjectBytes(key: string): Promise<Uint8Array | null> {
  try {
    const out = await r2().send(new GetObjectCommand({ Bucket: bucket(), Key: key }))
    const bytes = await out.Body?.transformToByteArray()
    return bytes ?? null
  } catch (err: any) {
    const status = err?.$metadata?.httpStatusCode
    if (status === 404 || err?.name === 'NoSuchKey') return null
    throw err
  }
}

/**
 * A readable stream of an object's bytes.
 *
 * Used for zipping a folder: the archive is streamed to the client as it is
 * built, so a 500 MB folder never exists in this process's memory. Reading each
 * file into a buffer first would defeat that entirely.
 */
export async function getObjectStream(key: string): Promise<Readable | null> {
  try {
    const out = await r2().send(new GetObjectCommand({ Bucket: bucket(), Key: key }))
    return (out.Body as Readable) ?? null
  } catch (err: any) {
    const status = err?.$metadata?.httpStatusCode
    if (status === 404 || err?.name === 'NoSuchKey') return null
    throw err
  }
}
