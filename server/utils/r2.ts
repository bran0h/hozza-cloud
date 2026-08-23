import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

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
function contentDisposition(kind: 'inline' | 'attachment', name?: string): string {
  if (!name) return kind
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

/** Returns null when the object is absent. */
export async function headObject(key: string) {
  try {
    const out = await r2().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }))
    return { size: Number(out.ContentLength ?? 0), contentType: out.ContentType ?? null }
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
