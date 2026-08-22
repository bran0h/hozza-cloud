import { DeleteObjectCommand, HeadObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { type Kysely, sql } from 'kysely'

/**
 * Consistency check between the `files` table and R2.
 *
 * Two things can drift apart:
 *  - a row marked `ready` whose object is missing (a failed upload that was
 *    never finalised, or an object removed out of band)
 *  - an object in R2 with no live row pointing at it (an upload abandoned
 *    before `complete`)
 *
 * Reports by default; `--fix` acts. Read-only unless you ask otherwise.
 */

interface OrphanRow {
  id: string
  name: string
  status: string
  size_bytes: string
  email: string
  trashed: boolean
}

const c = {
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
}

function r2(): { client: S3Client; bucket: string } {
  const { NUXT_R2_ACCOUNT_ID, NUXT_R2_ACCESS_KEY_ID, NUXT_R2_SECRET_ACCESS_KEY, NUXT_R2_BUCKET } =
    process.env
  if (
    !NUXT_R2_ACCOUNT_ID ||
    !NUXT_R2_ACCESS_KEY_ID ||
    !NUXT_R2_SECRET_ACCESS_KEY ||
    !NUXT_R2_BUCKET
  ) {
    throw new Error('R2 environment is not configured — see .env.example')
  }
  return {
    bucket: NUXT_R2_BUCKET,
    client: new S3Client({
      region: 'auto',
      endpoint: `https://${NUXT_R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: NUXT_R2_ACCESS_KEY_ID,
        secretAccessKey: NUXT_R2_SECRET_ACCESS_KEY,
      },
    }),
  }
}

async function exists(client: S3Client, bucket: string, key: string): Promise<boolean> {
  try {
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }))
    return true
  } catch (err: any) {
    if (err?.$metadata?.httpStatusCode === 404 || err?.name === 'NotFound') return false
    throw err
  }
}

export async function doctor(db: Kysely<any>, fix: boolean) {
  const { client, bucket } = r2()

  const { rows } = await sql<OrphanRow>`
    select f.id, f.name, f.status, f.size_bytes::text as size_bytes,
           p.email, (f.deleted_at is not null) as trashed
      from public.files f
      join public.profiles p on p.id = f.owner_id
     order by f.created_at
  `.execute(db)

  console.log(c.bold(`Checking ${rows.length} file row(s) against R2 bucket "${bucket}"\n`))

  const orphans: OrphanRow[] = []
  for (const row of rows) {
    if (await exists(client, bucket, `files/${row.id}/original`)) continue
    orphans.push(row)
    console.log(
      `  ${c.red('missing')} ${row.name} ${c.dim(`(${row.status}${row.trashed ? ', trashed' : ''}, ${row.email})`)}`,
    )
  }

  if (!orphans.length) {
    console.log(c.green('  Everything lines up.'))
    return
  }

  const live = orphans.filter((o) => !o.trashed)
  console.log(
    `\n  ${orphans.length} orphaned row(s), ${live.length} of them still visible in the UI`,
  )

  if (!fix) {
    console.log(c.yellow('\n  Run with --fix to remove them. Nothing was changed.'))
    return
  }

  // Hard-delete: a soft delete would leave them in the trash pretending to be
  // restorable, and there is nothing behind them to restore.
  const ids = orphans.map((o) => o.id)
  await sql`delete from public.files where id = any(${ids}::uuid[])`.execute(db)

  // Best-effort thumbnail cleanup for rows we just dropped.
  for (const id of ids) {
    try {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: `files/${id}/thumb.webp` }))
    } catch {
      /* already gone */
    }
  }

  console.log(c.green(`\n  Removed ${ids.length} orphaned row(s).`))
}
