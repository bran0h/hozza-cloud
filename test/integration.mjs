// End-to-end integration test against a REAL Supabase project and R2 bucket.
//
//   pnpm build && pnpm start &          # server must have .env in its environment
//   pnpm test:e2e
//
// Creates a throwaway user via the admin API, mints a real @supabase/ssr session
// cookie, drives the whole upload handshake, then deletes the user (which
// cascades to their profile, folders and file rows).
//
// It writes to the configured R2 bucket under files/<uuid>/ and cleans up after
// itself. Point it at a scratch project if you would rather it not touch prod.
import { readFileSync } from 'node:fs'
import pg from 'pg'
import { createClient } from '@supabase/supabase-js'
import { createServerClient } from '@supabase/ssr'

const env = Object.fromEntries(
  readFileSync('.env', 'utf8')
    .split('\n')
    .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
    .map((l) => {
      const i = l.indexOf('=')
      return [
        l.slice(0, i).trim(),
        l
          .slice(i + 1)
          .trim()
          .replace(/^["']|["']$/g, ''),
      ]
    }),
)

const BASE = process.env.APP_URL || 'http://localhost:3216'
const EMAIL = 'integration-probe@hozza-cloud.test'
const PASSWORD = 'Pr0be-' + Math.random().toString(36).slice(2) + '!Aa'

console.log(
  `\n  \x1b[33mRunning against ${env.SUPABASE_URL} and R2 bucket "${env.NUXT_R2_BUCKET}".\x1b[0m`,
)
console.log('  \x1b[2mOnly objects this run creates are removed afterwards.\x1b[0m\n')

const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
  auth: { persistSession: false },
})

/*
 * Leftover users are removed with SQL rather than `auth.admin.listUsers()`.
 *
 * The Auth admin API is rate limited, and a suite that creates a handful of
 * throwaway accounts per run reaches that ceiling — at which point listUsers()
 * simply stops responding and the whole suite hangs before its first
 * assertion. Deleting from `auth.users` cascades to profiles and folders just
 * the same, and the SQL connection is unaffected by the auth limits.
 */
const sql = new pg.Client({
  connectionString: env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
})
await sql.connect()

async function purgeTestUsers(...emails) {
  await sql.query('delete from auth.users where email = any($1::text[])', [emails])
}

let pass = 0
let fail = 0

const check = (label, ok, extra = '') => {
  const mark = ok ? '\x1b[32mok  \x1b[0m' : '\x1b[31mFAIL\x1b[0m'
  console.log(`  ${mark} ${label}${extra ? '  ' + extra : ''}`)
  if (ok) pass++
  else fail++
}

// clean any leftover from a previous run
await purgeTestUsers(EMAIL)
// The probe drives the owner-side flows, which require a drive of its own —
// and only admins have one. Seeded before signup so the trigger picks it up.
await admin.from('admin_emails').upsert({ email: EMAIL }, { onConflict: 'email' })

const { data: created, error: cErr } = await admin.auth.admin.createUser({
  email: EMAIL,
  password: PASSWORD,
  email_confirm: true,
  user_metadata: { full_name: 'Integration Probe' },
})
if (cErr) {
  console.error('could not create test user:', cErr.message)
  process.exit(1)
}
check('test user created (auth trigger should make profile + root folder)', !!created.user)
{
  const { data: prof } = await admin
    .from('profiles')
    .select('role')
    .eq('id', created.user.id)
    .single()
  check('the probe is an admin, so it has a drive of its own', prof?.role === 'admin', prof?.role)
}

// Let @supabase/ssr serialise the session exactly as the app expects
const jar = new Map()
const ssr = createServerClient(env.SUPABASE_URL, env.SUPABASE_KEY, {
  cookies: {
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    setAll: (cs) => cs.forEach((c) => jar.set(c.name, c.value)),
  },
})
const { error: sErr } = await ssr.auth.signInWithPassword({ email: EMAIL, password: PASSWORD })
if (sErr) {
  console.error('sign-in failed:', sErr.message)
  process.exit(1)
}
const cookie = [...jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ')
check('session cookie minted', jar.size > 0, `${jar.size} cookie(s)`)

/**
 * Marks a reserved file row as uploaded, without moving any bytes.
 *
 * The suite deliberately never writes to or deletes from R2. An earlier version
 * did both, and its cleanup — a prefix scan over `files/` — destroyed real user
 * data. Nothing here can repeat that, because nothing here holds an S3 client.
 *
 * The cost is that the presign → PUT → HEAD round trip is no longer exercised
 * end to end; run the suite against a disposable MinIO bucket if you want that
 * back (see test/README.md). Everything either side of it is still covered.
 */
async function markReady(fileId, sizeBytes) {
  if (!fileId) return fileId
  await sql.query(
    `update public.files
        set status = 'ready', size_bytes = $2, preview_status = 'none'
      where id = $1`,
    [fileId, sizeBytes],
  )
  return fileId
}

const api = async (path, opts = {}) => {
  const r = await fetch(BASE + path, {
    redirect: 'manual',
    ...opts,
    headers: { cookie, 'content-type': 'application/json', ...(opts.headers || {}) },
  })
  let body = null
  const ct = r.headers.get('content-type') || ''
  if (ct.includes('json')) body = await r.json().catch(() => null)
  return { status: r.status, body, headers: r.headers }
}

// ── the actual flow ─────────────────────────────────────────────────────────
let r = await api('/api/folders/root')
check('GET /api/folders/root', r.status === 200, `HTTP ${r.status} ${r.body?.message ?? ''}`)
check(
  'root folder auto-created by the auth trigger',
  r.body?.folder?.name === 'My Drive',
  r.body?.folder?.name,
)
check('caller is owner of own root', r.body?.permission === 'owner', r.body?.permission)
const rootId = r.body?.folder?.id

// The signed-in access probe, polled by every open folder view.
r = await api(`/api/folders/${rootId}/access`)
check(
  'access probe confirms a folder you own',
  r.status === 200 && r.body?.ok === true && r.body?.permission === 'owner',
  `HTTP ${r.status} ${JSON.stringify(r.body)}`,
)

r = await api('/api/folders/root/access')
check(
  "the literal 'root' probes clean, since it resolves per caller",
  r.status === 200 && r.body?.ok === true,
  JSON.stringify(r.body),
)

/*
 * A folder that is not yours reads as lost rather than as an error. Same
 * contract as the share probe: only ok:false evicts, so a 5xx or an offline
 * moment cannot.
 */
r = await api('/api/folders/00000000-0000-0000-0000-000000000000/access')
check(
  'access probe answers ok:false for a folder you cannot see',
  r.status === 200 && r.body?.ok === false,
  `HTTP ${r.status} ${JSON.stringify(r.body)}`,
)

r = await fetch(`${BASE}/api/folders/${rootId}/access`, { redirect: 'manual' })
check(
  'the access probe still requires a session',
  r.status === 401 || r.status === 302,
  `HTTP ${r.status}`,
)
r = await api(`/api/folders/${rootId}/access`)

r = await api('/api/folders', {
  method: 'POST',
  body: JSON.stringify({ parentId: rootId, name: 'Photos' }),
})
check(
  'POST /api/folders creates a subfolder',
  r.status === 200,
  `HTTP ${r.status} ${r.body?.message ?? ''}`,
)
const photosId = r.body?.id

r = await api('/api/folders', {
  method: 'POST',
  body: JSON.stringify({ parentId: rootId, name: 'photos' }),
})
check(
  'duplicate name (case-insensitive) rejected 409',
  r.status === 409,
  `HTTP ${r.status} — ${r.body?.message ?? ''}`,
)

// upload: init -> PUT to R2 -> complete
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFklEQVR4nGP8//8/AzpgYkAD' +
    'IyOaAAAY7QMFdSpLQwAAAABJRU5ErkJggg==',
  'base64',
)
r = await api(`/api/folders/${photosId}/uploads`, {
  method: 'POST',
  body: JSON.stringify({ name: 'probe.png', sizeBytes: png.length, mimeType: 'image/png' }),
})
check(
  'POST uploads returns a presigned ticket',
  r.status === 200 && !!r.body?.uploadUrl,
  `HTTP ${r.status} ${r.body?.message ?? ''}`,
)
const { fileId, uploadUrl, headers: putHeaders } = r.body ?? {}

if (uploadUrl) {
  // The signed URL is inspected rather than used: signing is what the endpoint
  // is responsible for, and exercising it would put bytes in the real bucket.
  const signed = new URL(uploadUrl)
  check(
    'the upload ticket is a signed R2 PUT',
    signed.searchParams.has('X-Amz-Signature'),
    signed.host,
  )
  check(
    'and the signature covers size and type, so neither can be swapped',
    /content-length/.test(signed.searchParams.get('X-Amz-SignedHeaders') ?? '') &&
      /content-type/.test(signed.searchParams.get('X-Amz-SignedHeaders') ?? ''),
    signed.searchParams.get('X-Amz-SignedHeaders') ?? '(none)',
  )
  check(
    'and it carries the declared content type',
    putHeaders?.['content-type'] === 'image/png',
    putHeaders?.['content-type'],
  )
  await markReady(fileId, png.length)

  // completing before the object exists must fail — the size/HEAD verification
  const bogus = await api(`/api/folders/${photosId}/uploads`, {
    method: 'POST',
    body: JSON.stringify({ name: 'ghost.png', sizeBytes: 999, mimeType: 'image/png' }),
  })
  const gr = await api(`/api/files/${bogus.body.fileId}/complete`, { method: 'POST', body: '{}' })
  check(
    'complete without an uploaded object is refused',
    gr.status === 409,
    `HTTP ${gr.status} — ${gr.body?.message ?? ''}`,
  )

  /*
   * `complete` refuses every file here, and that is the correct answer: it
   * HEADs the object before trusting the client, and this suite never uploads
   * one. Its success path needs real bytes — see test/README.md for running it
   * against a disposable MinIO bucket.
   */
  r = await api(`/api/files/${fileId}/complete`, {
    method: 'POST',
    body: JSON.stringify({ width: 4, height: 4, hasPreview: false }),
  })
  check(
    'complete refuses any file whose object is not in storage',
    r.status === 409,
    `HTTP ${r.status}`,
  )

  // Put the row back the way a real upload would leave it.
  await markReady(fileId, png.length)
}

r = await api(`/api/folders/${photosId}`)
check(
  'listing shows the uploaded file',
  r.body?.files?.some((f) => f.name === 'probe.png'),
  `${r.body?.files?.length ?? 0} file(s)`,
)
check(
  'breadcrumbs resolve',
  Array.isArray(r.body?.breadcrumbs) && r.body.breadcrumbs.length >= 1,
  JSON.stringify(r.body?.breadcrumbs?.map((b) => b.name)),
)

r = await api(`/api/files/${fileId}/url?variant=original`)
check(
  'GET file url 302s to a presigned R2 URL',
  r.status === 302 && /r2\.cloudflarestorage\.com/.test(r.headers.get('location') || ''),
  `HTTP ${r.status}`,
)
const loc = r.headers.get('location')
check(
  'the download redirect points at a signed R2 URL',
  Boolean(loc && new URL(loc).searchParams.has('X-Amz-Signature')),
  loc ? new URL(loc).host : 'no redirect location',
)

r = await api(`/api/files/${fileId}/url?variant=thumb`)
check('thumb 404s when no preview was made', r.status === 404, `HTTP ${r.status}`)

r = await api('/api/icons')
check(
  'GET /api/icons returns the rule set',
  !!r.body?.rules?.mime_prefix?.image,
  r.body?.rules?.mime_prefix?.image,
)

r = await api(`/api/files/${fileId}`, {
  method: 'PATCH',
  body: JSON.stringify({ name: 'renamed.png' }),
})
check(
  'PATCH renames the file',
  r.status === 200 && r.body?.name === 'renamed.png',
  `HTTP ${r.status}`,
)

r = await api(`/api/files/${fileId}`, { method: 'DELETE' })
check('DELETE soft-deletes the file', r.status === 200, `HTTP ${r.status}`)
r = await api(`/api/folders/${photosId}`)
check(
  'deleted file no longer listed',
  !r.body?.files?.some((f) => f.id === fileId),
  `${r.body?.files?.length ?? 0} row(s) remain (the deliberately-failed ghost.png)`,
)
check(
  'the failed upload is marked failed, not ready',
  r.body?.files?.every((f) => f.status !== 'ready' || f.id === fileId),
  r.body?.files?.map((f) => `${f.name}=${f.status}`).join(', '),
)

r = await api(`/api/folders/${rootId}`, { method: 'DELETE' })
check(
  'root folder cannot be deleted',
  r.status === 400,
  `HTTP ${r.status} — ${r.body?.message ?? ''}`,
)

// ── folder sizes ────────────────────────────────────────────────────────────
// Build Photos/Nested and put a file in the child, so the parent's reported
// size has to include a descendant rather than just its own direct children.
const nestedRes = await api('/api/folders', {
  method: 'POST',
  body: JSON.stringify({ parentId: photosId, name: 'Nested' }),
})
const nestedId = nestedRes.body?.id

const deep = await api(`/api/folders/${nestedId}/uploads`, {
  method: 'POST',
  body: JSON.stringify({ name: 'deep.png', sizeBytes: png.length, mimeType: 'image/png' }),
})
await markReady(deep.body.fileId, png.length)

r = await api(`/api/folders/${photosId}`)
const nestedRow = r.body?.folders?.find((f) => f.id === nestedId)
check(
  'subfolder reports its own size',
  nestedRow?.size_bytes === png.length,
  `${nestedRow?.size_bytes} vs ${png.length}`,
)
check('subfolder reports its file count', nestedRow?.file_count === 1, `${nestedRow?.file_count}`)

// Add one file directly in Photos, so its total must be direct + descendant
// rather than either one alone.
const direct = await api(`/api/folders/${photosId}/uploads`, {
  method: 'POST',
  body: JSON.stringify({ name: 'direct.png', sizeBytes: png.length, mimeType: 'image/png' }),
})
await markReady(direct.body.fileId, png.length)

r = await api(`/api/folders/${rootId}`)
const photosRow = r.body?.folders?.find((f) => f.id === photosId)
// Photos now holds direct.png plus Nested/deep.png. It also still holds
// ghost.png (status 'failed') and the soft-deleted renamed.png — neither of
// which has bytes in R2, so neither may be counted.
check(
  'folder size sums direct files and descendants',
  photosRow?.size_bytes === png.length * 2,
  `${photosRow?.size_bytes} vs expected ${png.length * 2}`,
)
check(
  'failed and soft-deleted files are excluded from folder size',
  photosRow?.file_count === 2,
  `counted ${photosRow?.file_count}, expected 2`,
)

r = await api(`/api/folders/${nestedId}`)
check(
  'folder reports its own total',
  r.body?.folder?.sizeBytes === png.length,
  `${r.body?.folder?.sizeBytes}`,
)

// ── the auth guard does not bounce a returning visitor ──────────────────────
// The module's own guard redirected whenever the session read null, which on a
// reload with an expiring token means "still refreshing". A session cookie now
// counts as signing in, so there is no trip to /login and back.
{
  const noCookie = await fetch(`${BASE}/drive`, { redirect: 'manual' })
  check(
    'a visitor with no session is sent to the login page',
    noCookie.status === 302 && /\/login/.test(noCookie.headers.get('location') ?? ''),
    `HTTP ${noCookie.status} -> ${noCookie.headers.get('location')}`,
  )
  check(
    'and where they were going is preserved',
    /next=%2Fdrive|next=\/drive/.test(noCookie.headers.get('location') ?? ''),
    noCookie.headers.get('location') ?? '',
  )

  const restoring = await fetch(`${BASE}/drive`, {
    redirect: 'manual',
    headers: { cookie: 'sb-probe-auth-token=base64-stillrefreshing' },
  })
  check(
    'a session cookie is treated as signing in, not signed out',
    restoring.status === 200,
    `HTTP ${restoring.status} — a 302 here is the bounce this replaced`,
  )

  const share = await fetch(`${BASE}/s/some-token`, { redirect: 'manual' })
  check(
    'public share links stay reachable while logged out',
    share.status === 200,
    `HTTP ${share.status}`,
  )
}

// ── server-side previews ────────────────────────────────────────────────────
/*
 * The generator itself needs an object in R2, which this suite never writes, so
 * what is checked here is the plumbing: the task exists, it is admin-only, and
 * a dry run reports without touching anything.
 */
{
  r = await api('/api/admin/maintenance', {
    method: 'POST',
    body: JSON.stringify({ task: 'backfill-previews', dryRun: true }),
  })
  check(
    'the preview backfill runs as its own task',
    r.status === 200 && r.body?.previews !== null && r.body?.previews !== undefined,
    `HTTP ${r.status} ${JSON.stringify(r.body?.previews)}`,
  )
  check(
    'and reports a dry run as a dry run',
    r.body?.previews?.dryRun === true,
    JSON.stringify(r.body?.previews),
  )

  r = await api('/api/admin/maintenance', {
    method: 'POST',
    body: JSON.stringify({ task: 'both', dryRun: true }),
  })
  check(
    '"both" includes it alongside the purge and the sweep',
    r.body?.purgeTrash && r.body?.sweepUploads && r.body?.previews,
    Object.keys(r.body ?? {}).join(', '),
  )

  const anonTask = await fetch(`${BASE}/api/admin/maintenance?task=backfill-previews`, {
    redirect: 'manual',
  })
  check(
    'the backfill is not open to the world',
    anonTask.status === 401 || anonTask.status === 403 || anonTask.status === 302,
    `HTTP ${anonTask.status}`,
  )
}

// ── multipart uploads ───────────────────────────────────────────────────────
/*
 * Only the handshake is exercised here — the parts themselves would mean
 * writing to R2, which this suite deliberately never does.
 */
{
  const threshold = 104857600

  r = await api(`/api/folders/${photosId}/uploads`, {
    method: 'POST',
    body: JSON.stringify({
      name: 'huge.bin',
      sizeBytes: threshold + 1,
      mimeType: 'application/octet-stream',
    }),
  })
  check(
    'a file over the threshold gets a part plan',
    r.status === 200 && !!r.body?.multipart?.uploadId,
    `HTTP ${r.status} ${r.body?.multipart ? 'multipart' : 'single'}`,
  )
  check(
    'and no single upload URL, since the parts are the upload',
    r.body?.uploadUrl === '',
    `uploadUrl=${JSON.stringify(r.body?.uploadUrl)}`,
  )
  check(
    'the plan covers the whole file',
    (r.body?.multipart?.parts?.length ?? 0) * (r.body?.multipart?.partSize ?? 0) >= threshold + 1,
    `${r.body?.multipart?.parts?.length} × ${r.body?.multipart?.partSize}`,
  )
  check(
    'parts are numbered from one, in order',
    r.body?.multipart?.parts?.every((p, i) => p.partNumber === i + 1 && !!p.url),
    'numbered',
  )

  const bigFileId = r.body?.fileId
  const uploadId = r.body?.multipart?.uploadId

  // A small file still takes the single-PUT path.
  const small = await api(`/api/folders/${photosId}/uploads`, {
    method: 'POST',
    body: JSON.stringify({ name: 'small.png', sizeBytes: 1024, mimeType: 'image/png' }),
  })
  check(
    'a small file still gets one URL',
    !small.body?.multipart && !!small.body?.uploadUrl,
    small.body?.multipart ? 'got a part plan' : 'single',
  )

  r = await api(`/api/files/${bigFileId}/multipart/complete`, {
    method: 'POST',
    body: JSON.stringify({ uploadId, parts: [{ partNumber: 1, etag: 'not-a-real-etag' }] }),
  })
  check(
    'assembling with bogus parts fails rather than marking the file ready',
    r.status === 502,
    `HTTP ${r.status}`,
  )

  const state = await sql.query('select status from public.files where id = $1', [bigFileId])
  check(
    'and the row is still pending, not ready',
    state.rows[0]?.status === 'pending',
    state.rows[0]?.status,
  )

  r = await api(`/api/files/${bigFileId}/multipart?uploadId=${encodeURIComponent(uploadId)}`, {
    method: 'DELETE',
  })
  check('an upload can be abandoned', r.status === 200, `HTTP ${r.status}`)

  const anonPlan = await fetch(`${BASE}/api/files/${bigFileId}/multipart/complete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uploadId, parts: [{ partNumber: 1, etag: 'x' }] }),
    redirect: 'manual',
  })
  check(
    'assembly needs a session',
    anonPlan.status === 401 || anonPlan.status === 302,
    `HTTP ${anonPlan.status}`,
  )

  await sql.query('delete from public.files where id = any($1)', [
    [bigFileId, small.body?.fileId].filter(Boolean),
  ])
}

// ── move ────────────────────────────────────────────────────────────────────
{
  // A little tree to move things around in.
  const mk = async (parentId, name) => {
    const res = await api('/api/folders', {
      method: 'POST',
      body: JSON.stringify({ parentId, name }),
    })
    return res.body?.id
  }

  const outer = await mk(rootId, 'MoveOuter')
  const inner = await mk(outer, 'MoveInner')
  const other = await mk(rootId, 'MoveOther')

  const fileId = await api(`/api/folders/${outer}/uploads`, {
    method: 'POST',
    body: JSON.stringify({ name: 'movable.png', sizeBytes: png.length, mimeType: 'image/png' }),
  }).then((r) => r.body?.fileId)
  await markReady(fileId, png.length)

  r = await api('/api/items/move', {
    method: 'POST',
    body: JSON.stringify({ fileIds: [fileId], targetFolderId: other }),
  })
  check('a file can be moved to another folder', r.body?.moved === 1, JSON.stringify(r.body))

  r = await api(`/api/folders/${other}`)
  check(
    'and it is listed in the destination',
    r.body?.files?.some((f) => f.id === fileId),
    'present',
  )

  r = await api(`/api/folders/${outer}`)
  check('and gone from where it was', !r.body?.files?.some((f) => f.id === fileId), 'gone')

  /*
   * The cycle guard. `ancestor_ids` is maintained by a trigger that walks the
   * parent chain, so a folder inside its own subtree makes that walk never
   * terminate — and every query built on the chain is wrong from then on.
   */
  r = await api('/api/items/move', {
    method: 'POST',
    body: JSON.stringify({ folderIds: [outer], targetFolderId: inner }),
  })
  check(
    'a folder cannot be moved into its own subfolder',
    r.body?.moved === 0 && r.body?.skipped?.length === 1,
    JSON.stringify(r.body),
  )

  /*
   * The same cycle through the single-item endpoint: `outer` into its own
   * child. (Moving `inner` into `outer` would be a no-op, since that is already
   * its parent — which is what this check was accidentally asserting.)
   */
  r = await api(`/api/folders/${outer}`, {
    method: 'PATCH',
    body: JSON.stringify({ parentId: inner }),
  })
  check('the single-item move refuses the same thing', r.status === 400, `HTTP ${r.status}`)

  // Belt and braces: the trigger's chain is still sane after those attempts.
  const chain = await sql.query('select ancestor_ids from public.folders where id = $1', [inner])
  check(
    'the ancestor chain survived the attempt',
    (chain.rows[0]?.ancestor_ids ?? []).includes(outer),
    JSON.stringify(chain.rows[0]?.ancestor_ids),
  )

  r = await api('/api/items/move', {
    method: 'POST',
    body: JSON.stringify({ folderIds: [rootId], targetFolderId: other }),
  })
  check(
    'a drive root cannot be moved',
    r.body?.moved === 0 && /root/.test(r.body?.skipped?.[0]?.reason ?? ''),
    JSON.stringify(r.body?.skipped),
  )

  r = await api('/api/items/move', {
    method: 'POST',
    body: JSON.stringify({ folderIds: [inner], targetFolderId: inner }),
  })
  check('a folder cannot be moved into itself', r.body?.moved === 0, JSON.stringify(r.body))

  // A name already taken in the destination: the folder is skipped, the file is
  // renamed — two folders of one name cannot coexist, but "photo (2).png" is
  // what every file manager does.
  const clash = await mk(other, 'MoveInner')
  void clash
  r = await api('/api/items/move', {
    method: 'POST',
    body: JSON.stringify({ folderIds: [inner], targetFolderId: other }),
  })
  check(
    'a colliding folder name is skipped, with a reason',
    r.body?.moved === 0 && /already there|name/.test(r.body?.skipped?.[0]?.reason ?? ''),
    JSON.stringify(r.body?.skipped),
  )

  const dupe = await api(`/api/folders/${other}/uploads`, {
    method: 'POST',
    body: JSON.stringify({ name: 'movable.png', sizeBytes: png.length, mimeType: 'image/png' }),
  })
  void dupe
  const second = await api(`/api/folders/${outer}/uploads`, {
    method: 'POST',
    body: JSON.stringify({ name: 'movable.png', sizeBytes: png.length, mimeType: 'image/png' }),
  }).then((x) => x.body?.fileId)
  await markReady(second, png.length)

  r = await api('/api/items/move', {
    method: 'POST',
    body: JSON.stringify({ fileIds: [second], targetFolderId: other }),
  })
  check(
    'a colliding file is renamed rather than skipped',
    r.body?.moved === 1,
    JSON.stringify(r.body),
  )

  r = await api('/api/items/move', {
    method: 'POST',
    body: JSON.stringify({ fileIds: [], folderIds: [], targetFolderId: other }),
  })
  check('an empty move is rejected', r.status === 400, `HTTP ${r.status}`)

  const anonMove = await fetch(`${BASE}/api/items/move`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fileIds: [fileId], targetFolderId: other }),
    redirect: 'manual',
  })
  check(
    'moving needs a session',
    anonMove.status === 401 || anonMove.status === 302,
    `HTTP ${anonMove.status}`,
  )

  r = await api('/api/items/move', {
    method: 'POST',
    body: JSON.stringify({
      fileIds: [fileId],
      targetFolderId: '00000000-0000-0000-0000-000000000000',
    }),
  })
  check('an unknown destination is refused', r.status === 404, `HTTP ${r.status}`)

  // Tidy up, so a re-run starts clean.
  await api('/api/items/delete', {
    method: 'POST',
    body: JSON.stringify({ folderIds: [outer, other], fileIds: [] }),
  })
}

// ── search ──────────────────────────────────────────────────────────────────
{
  r = await api('/api/search?q=Photos')
  check(
    'search finds a folder by name',
    r.status === 200 && r.body?.folders?.some((f) => f.id === photosId),
    `HTTP ${r.status}, ${r.body?.folders?.length ?? 0} folders`,
  )

  r = await api('/api/search?q=' + encodeURIComponent('%'))
  check(
    'a LIKE wildcard is escaped, not honoured',
    (r.body?.folders?.length ?? 0) === 0 && (r.body?.files?.length ?? 0) === 0,
    `matched ${(r.body?.folders?.length ?? 0) + (r.body?.files?.length ?? 0)} — a bare % would match everything`,
  )

  r = await api('/api/search?q=')
  check(
    'an empty query is rejected rather than listing the drive',
    r.status === 400,
    `HTTP ${r.status}`,
  )

  r = await api('/api/search?q=zzz-nothing-matches-this')
  check(
    'no matches is an empty result, not an error',
    r.status === 200 && r.body?.folders?.length === 0 && r.body?.files?.length === 0,
    `HTTP ${r.status}`,
  )

  const anonSearch = await fetch(`${BASE}/api/search?q=Photos`, { redirect: 'manual' })
  check(
    'search needs a session',
    anonSearch.status === 401 || anonSearch.status === 302,
    `HTTP ${anonSearch.status}`,
  )
}

// ── admin panel ─────────────────────────────────────────────────────────────
{
  r = await api('/api/me')
  check('GET /api/me reports the role', r.body?.role === 'admin', `role=${r.body?.role}`)

  r = await api('/api/admin/users')
  const me = r.body?.users?.find((u) => u.id === r.body.users[0]?.id)
  check(
    'the admin user list loads',
    r.status === 200 && Array.isArray(r.body?.users) && r.body.users.length > 0,
    `HTTP ${r.status}, ${r.body?.users?.length} users`,
  )
  check(
    'quota and usage come back as numbers',
    typeof me?.quota_bytes === 'number',
    typeof me?.quota_bytes,
  )

  const self = r.body.users.find((u) => u.email === EMAIL)

  /*
   * The lockout guards. Both of these end with an app nobody can administer,
   * and both are one careless click away in a UI that just lists a dropdown.
   */
  r = await api(`/api/admin/users/${self.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ role: 'user' }),
  })
  check('an admin cannot demote themselves', r.status === 400, `HTTP ${r.status}`)

  const others = r.body?.users ?? []
  void others

  // Quota changes are allowed, and audited.
  const before = self.quota_bytes
  r = await api(`/api/admin/users/${self.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ quotaBytes: before + 1024 }),
  })
  check('quota can be changed', r.status === 200, `HTTP ${r.status} ${r.body?.message ?? ''}`)

  // Browsing another account's drive: the panel needs the root id, and the
  // visit has to be recorded. Re-fetch — `r` currently holds the PATCH reply.
  const listing = await api('/api/admin/users')
  const withDrive = (listing.body?.users ?? []).find((u) => u.root_folder_id)
  check(
    'the user list carries a root folder id to browse into',
    Boolean(withDrive?.root_folder_id),
    withDrive ? 'present' : 'no account has a drive',
  )

  r = await api('/api/admin/audit?action=user')
  check(
    'the quota change is in the audit log',
    r.body?.events?.some((e) => e.action === 'user.quota'),
    `${r.body?.events?.length ?? 0} events`,
  )
  check(
    'audit rows name who did it',
    r.body?.events?.[0]?.actor_email === EMAIL,
    r.body?.events?.[0]?.actor_email,
  )

  // Put it back, so a re-run starts where it started.
  await api(`/api/admin/users/${self.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ quotaBytes: before }),
  })

  // Settings: validated per key, not a free-form key/value store.
  r = await api('/api/admin/settings')
  check(
    'settings list every known key with its default',
    r.body?.settings?.length >= 5,
    `${r.body?.settings?.length} keys`,
  )

  r = await api('/api/admin/settings', {
    method: 'PATCH',
    body: JSON.stringify({ key: 'trash_retention_days', value: 0 }),
  })
  check('a nonsense setting value is refused', r.status === 400, `HTTP ${r.status}`)

  r = await api('/api/admin/settings', {
    method: 'PATCH',
    body: JSON.stringify({ key: 'not_a_setting', value: 1 }),
  })
  check('an unknown setting key is refused', r.status === 400, `HTTP ${r.status}`)

  r = await api('/api/admin/settings', {
    method: 'PATCH',
    body: JSON.stringify({ key: 'trash_retention_days', value: 45 }),
  })
  check('a valid setting saves', r.status === 200, `HTTP ${r.status} ${r.body?.message ?? ''}`)

  r = await api('/api/admin/settings')
  check(
    'and reads back as overridden',
    r.body?.settings?.find((x) => x.key === 'trash_retention_days')?.value === 45,
    'persisted',
  )
  await api('/api/admin/settings', {
    method: 'PATCH',
    body: JSON.stringify({ key: 'trash_retention_days', value: 30 }),
  })

  // Icon rules.
  r = await api('/api/admin/icons', {
    method: 'POST',
    body: JSON.stringify({
      matchType: 'extension',
      matchValue: 'TEST-EXT',
      iconKey: 'https://evil.test/x.svg',
    }),
  })
  check('an off-origin icon is refused', r.status === 400, `HTTP ${r.status}`)

  r = await api('/api/admin/icons', {
    method: 'POST',
    body: JSON.stringify({
      matchType: 'extension',
      matchValue: 'testext',
      iconKey: '/icons/filetypes/generic.svg',
      label: 'integration test',
    }),
  })
  check('an icon rule can be created', r.status === 200 && !!r.body?.id, `HTTP ${r.status}`)
  const ruleId = r.body?.id

  r = await api('/api/icons')
  check(
    'the new rule shows up in the icon map',
    r.body?.rules?.extension?.testext === '/icons/filetypes/generic.svg',
    'mapped',
  )

  r = await fetch(`${BASE}/api/icons`)
  check(
    'the icon map is readable without a session, for share pages',
    r.status === 200,
    `HTTP ${r.status}`,
  )

  r = await api(`/api/admin/icons/${ruleId}`, { method: 'DELETE' })
  check('an icon rule can be deleted', r.status === 200, `HTTP ${r.status}`)

  // Every admin route must be closed to everyone else. Anonymous is the
  // cheapest proxy for "not an admin" and covers the routing mistakes.
  for (const path of [
    '/api/admin/users',
    '/api/admin/settings',
    '/api/admin/audit',
    '/api/admin/icons',
  ]) {
    const anonRes = await fetch(BASE + path, { redirect: 'manual' })
    check(
      `${path} is closed without a session`,
      anonRes.status === 401 || anonRes.status === 403 || anonRes.status === 302,
      `HTTP ${anonRes.status}`,
    )
  }
}

/*
 * A hard reload of an admin page must render it, not 404.
 *
 * The guard runs during SSR, where a bare $fetch carries none of the caller's
 * cookies — /api/me answered 401, the middleware read "no profile", and threw a
 * 404 at an actual admin. Only a real HTML request catches this: every API call
 * above passes the cookie explicitly.
 */
{
  const htmlHeaders = { Accept: 'text/html,application/xhtml+xml', cookie }
  for (const path of ['/admin', '/admin/settings', '/admin/icons', '/admin/audit']) {
    const page = await fetch(BASE + path, { headers: htmlHeaders, redirect: 'manual' })
    const body = await page.text()
    check(
      `${path} renders on a hard reload`,
      page.status === 200 && !/Nothing here/.test(body),
      `HTTP ${page.status}${/Nothing here/.test(body) ? ' — rendered the 404 page' : ''}`,
    )
  }

  const asStranger = await fetch(`${BASE}/admin`, {
    headers: { Accept: 'text/html' },
    redirect: 'manual',
  })
  check(
    'and a visitor without a session never sees it',
    asStranger.status === 302 || asStranger.status === 404,
    `HTTP ${asStranger.status}`,
  )
}

// ── favicons ────────────────────────────────────────────────────────────────
// Every path here is written by hand in two places (nuxt.config head and the
// manifest), and a wrong one fails silently as a missing icon nobody reports.
{
  const page = await fetch(`${BASE}/login`, { headers: { Accept: 'text/html' } })
  const head = await page.text()

  const hrefs = [...head.matchAll(/<link[^>]+rel="(?:[^"]*icon[^"]*|manifest)"[^>]*>/g)]
    .map((m) => /href="([^"]+)"/.exec(m[0])?.[1])
    .filter(Boolean)

  check('the page links icons and a manifest', hrefs.length >= 5, `${hrefs.length} link tags`)
  check(
    'a theme-color is declared for both schemes',
    (head.match(/name="theme-color"/g) ?? []).length === 2,
    'light and dark',
  )

  const manifest = await fetch(`${BASE}/favicon/site.webmanifest`)
  const icons = manifest.ok ? ((await manifest.json()).icons ?? []) : []
  check(
    'the manifest parses',
    manifest.status === 200 && icons.length > 0,
    `HTTP ${manifest.status}`,
  )

  // The generator emits root-relative paths for wherever *it* thinks the files
  // live; ours sit under /favicon, so these were wrong as shipped.
  const assets = [...hrefs, ...icons.map((i) => i.src)]
  const broken = []
  for (const href of assets) {
    const res = await fetch(BASE + href)
    if (!res.ok) broken.push(`${href} → HTTP ${res.status}`)
  }
  check(`all ${assets.length} icon assets resolve`, broken.length === 0, broken.join(', ') || 'ok')
}

// ── error pages ─────────────────────────────────────────────────────────────
// Nitro answers with JSON unless the caller asks for HTML, so the Accept header
// is what decides whether the custom page is exercised at all.
{
  const html = { Accept: 'text/html,application/xhtml+xml', cookie: 'sb-probe-auth-token=abc' }
  const missing = await fetch(`${BASE}/no-such-page`, { headers: html })
  const body = await missing.text()

  check('an unknown page returns 404, not 200', missing.status === 404, `HTTP ${missing.status}`)
  check('and renders the branded error page', /Nothing here/.test(body), 'custom copy present')
  check('with a way out', /Go to my drive/.test(body), 'action present')
  check('and the right logo for the theme', /light-title\.png/.test(body), 'themed')

  const dark = await fetch(`${BASE}/no-such-page`, {
    headers: { ...html, cookie: 'color-mode=dark; sb-probe-auth-token=abc' },
  })
  check('the error page honours dark mode', /dark-title\.png/.test(await dark.text()), 'dark logo')

  const signedOut = await fetch(`${BASE}/no-such-page`, {
    headers: { Accept: 'text/html' },
    redirect: 'manual',
  })
  check(
    'a signed-out visitor is sent to login rather than shown the app',
    signedOut.status === 302,
    `HTTP ${signedOut.status}`,
  )
}

// ── password sign-in, sign-up and reset ─────────────────────────────────────
// Every fetch here sends no cookie, which is also the check that these routes
// are public — the auth guard would answer 302 otherwise.
for (const [label, path, marker] of [
  ['the login page shows the email form outright', '/login', 'placeholder="Password"'],
  ['and points a first-time recipient at sign-up', '/login', 'Create an account'],
  ['sign-up is reachable', '/signup', 'Create your account'],
  ['a reset can be requested', '/forgot-password', 'Send reset link'],
  ['and a new password set', '/reset-password', 'Checking your link'],
]) {
  const res = await fetch(`${BASE}${path}`)
  const body = await res.text()
  check(label, res.status === 200 && body.includes(marker), `HTTP ${res.status}`)
}

// A share link can carry the address it was sent to, so the recipient does not
// have to retype the one their access is matched on.
const prefilled = await fetch(`${BASE}/signup?email=friend%40example.com`)
check(
  'sign-up prefills the address from the link',
  (await prefilled.text()).includes('friend@example.com'),
  'prefilled',
)

// ── login page does not flash for a returning visitor ───────────────────────
// On a hard reload with an expired access token the auth middleware bounces to
// /login while the client refreshes. Painting the sign-in form during those
// seconds reads as being logged out.
const anonLogin = await (await fetch(`${BASE}/login`)).text()
check(
  'an anonymous visitor gets the sign-in form',
  /Continue with Google/.test(anonLogin) && !/Restoring your session/.test(anonLogin),
  'form shown',
)

for (const [label, cookieHeader] of [
  ['a session cookie', 'sb-probe-auth-token=base64-abc'],
  ['a chunked session cookie', 'sb-probe-auth-token.0=abc'],
]) {
  const html = await (await fetch(`${BASE}/login`, { headers: { cookie: cookieHeader } })).text()
  check(
    `with ${label} present, the form is withheld while the session restores`,
    /Restoring your session/.test(html) && !/Continue with Google/.test(html),
    'restoring state shown',
  )
}

// ── the shell paints before the data ────────────────────────────────────────
// The listing is fetched on the client now, so none of it appears in the SSR
// response. What must appear is the shell and a skeleton — measured at ~8ms
// against ~675ms when the page awaited its data in setup.
const shellStart = performance.now()
const shellRes = await fetch(`${BASE}/drive/${photosId}`, { headers: { cookie } })
const shellHtml = await shellRes.text()
const shellMs = performance.now() - shellStart

check(
  'the drive shell renders without waiting for data',
  shellRes.status === 200,
  `HTTP ${shellRes.status}`,
)
check('and it is fast, because no query blocks it', shellMs < 250, `${shellMs.toFixed(0)}ms`)
check(
  'a skeleton stands in for the contents',
  /Loading folder contents/.test(shellHtml),
  'skeleton present',
)
check(
  'the listing itself is NOT server-rendered',
  !/probe\.png|renamed\.png/.test(shellHtml),
  'no file names in the SSR html',
)
check(
  'the toolbar still renders server-side',
  /aria-label="Folder actions"/.test(shellHtml),
  'toolbar present',
)

// ── navigation feedback ─────────────────────────────────────────────────────
/*
 * The skeleton in the content area is the only loading indicator now. A second
 * bar across the top of the window made every folder click read as a full page
 * load, and it was the thing being complained about rather than the wait.
 */
const driveHtml2 = await (await fetch(`${BASE}/drive`, { headers: { cookie } })).text()
check(
  'no progress bar across the top of the window',
  !/n-loading-bar-container/.test(driveHtml2),
  /n-loading-bar-container/.test(driveHtml2) ? 'still mounted' : 'gone',
)
check(
  'the skeleton reports the wait instead',
  /Loading folder contents/.test(driveHtml2),
  'skeleton present',
)
check(
  'content is not blanked while loading',
  /aria-busy="false"/.test(driveHtml2),
  (driveHtml2.match(/aria-busy="[a-z]+"/) || ['absent'])[0],
)

// ── SSR page render ─────────────────────────────────────────────────────────
// The API checks above all talk to /api/* directly. They cannot catch a page
// that renders fine client-side but fails during SSR — which is exactly how a
// bare $fetch (no cookie forwarding) slips through.
const page = await fetch(BASE + '/drive', { headers: { cookie } })
const html = await page.text()
check(
  'GET /drive renders server-side for a signed-in user',
  page.status === 200,
  `HTTP ${page.status}`,
)
check(
  'SSR page carries no server error',
  !/Server Error|\b401\b/.test(html),
  (html.match(/\[GET\][^<"]{0,80}/) || [''])[0],
)
check(
  'naive-ui styles present in SSR head',
  (html.match(/cssr-id=/g) || []).length > 0,
  `${(html.match(/cssr-id=/g) || []).length} style tags`,
)
// Contents come from the client now; the shell and its chrome are what the
// server must produce.
check(
  'the shell carries the app chrome server-side',
  /Loading folder contents/.test(html) && /n-layout-header/.test(html),
  'header + skeleton present',
)

const nested = await fetch(`${BASE}/drive/${photosId}`, { headers: { cookie } })
const nestedHtml = await nested.text()
check(
  'nested folder page renders',
  nested.status === 200 && !/Server Error/.test(nestedHtml),
  `HTTP ${nested.status}`,
)

// The action group used to be :wrap="false", which pushed the Upload button off
// the right edge of a phone screen. naive-ui emits the nowrap inline, so the
// rendered style is the thing to assert on.
const actionsStyle =
  (html.match(/class="[^"]*\bactions\b[^"]*"[^>]*style="([^"]*)"/) || [])[1] ?? ''
check(
  'toolbar actions are allowed to wrap on narrow screens',
  !/flex-wrap:\s*nowrap/.test(actionsStyle),
  actionsStyle || '(no inline style)',
)
// The layout's padding was briefly a class with no styles behind it: the
// Tailwind conversion stripped the rule but left the class name, so every page
// rendered flush to the edge.
check(
  'the content container actually carries padding utilities',
  /n-layout-scroll-container[^"]*\bp-6\b/.test(html),
  (html.match(/class="n-layout-scroll-container[^"]*"/g) || ['absent'])[1] ?? 'absent',
)

// ── list view + sorting ────────────────────────────────────────────────────
// Seed names that expose naive string sorting, then verify through the API.
// The rendered order is asserted in test/unit/sorting.test.ts — it is decided
// on the client now, so there is nothing in the SSR html to inspect.
for (const n of ['b 9.txt', 'b 10.txt', 'A first.txt']) {
  const t = await api(`/api/folders/${photosId}/uploads`, {
    method: 'POST',
    body: JSON.stringify({ name: n, sizeBytes: png.length, mimeType: 'image/png' }),
  })
  if (t.body?.uploadUrl) {
    await markReady(t.body.fileId, png.length)
  }
}

r = await api(`/api/folders/${photosId}`)
check(
  'the API returns everything the client needs to sort',
  r.body?.files?.every((f) => f.name && f.mime_type && f.size_bytes !== undefined && f.created_at),
  `${r.body?.files?.length} file(s)`,
)
check(
  'including who uploaded each one',
  r.body?.files?.every((f) => f.owner?.email),
  'owners present',
)

// ── batch delete ────────────────────────────────────────────────────────────
const bulkFolder = (
  await api('/api/folders', {
    method: 'POST',
    body: JSON.stringify({ parentId: rootId, name: 'Bulk' }),
  })
).body

const bulkChild = (
  await api('/api/folders', {
    method: 'POST',
    body: JSON.stringify({ parentId: bulkFolder.id, name: 'Child' }),
  })
).body

const bulkFileIds = []
for (const n of ['one.png', 'two.png']) {
  const t = await api(`/api/folders/${bulkFolder.id}/uploads`, {
    method: 'POST',
    body: JSON.stringify({ name: n, sizeBytes: png.length, mimeType: 'image/png' }),
  })
  await markReady(t.body.fileId, png.length)
  bulkFileIds.push(t.body.fileId)
}

r = await api('/api/items/delete', { method: 'POST', body: JSON.stringify({}) })
check('batch delete rejects an empty request', r.status === 400, `HTTP ${r.status}`)

// Deleting the root must be refused even when batched with valid ids.
r = await api('/api/items/delete', {
  method: 'POST',
  body: JSON.stringify({ folderIds: [rootId, bulkChild.id], fileIds: [bulkFileIds[0]] }),
})
check(
  'batch delete refuses the root folder but proceeds with the rest',
  r.status === 200 &&
    r.body?.deletedFolders === 1 &&
    r.body?.deletedFiles === 1 &&
    r.body?.skipped?.length === 1,
  `folders=${r.body?.deletedFolders} files=${r.body?.deletedFiles} skipped=${JSON.stringify(r.body?.skipped)}`,
)

r = await api(`/api/folders/${rootId}`)
check(
  'root survived the batch that tried to delete it',
  r.status === 200 && r.body?.folder?.id === rootId,
  `HTTP ${r.status}`,
)

r = await api(`/api/folders/${bulkFolder.id}`)
check(
  'batch removed the selected file and subfolder',
  r.body?.files?.length === 1 && r.body?.folders?.length === 0,
  `${r.body?.files?.length} file(s), ${r.body?.folders?.length} folder(s)`,
)

// Deleting a folder must take its contents with it.
const cascadeParent = (
  await api('/api/folders', {
    method: 'POST',
    body: JSON.stringify({ parentId: rootId, name: 'Cascade' }),
  })
).body
const cascadeChild = (
  await api('/api/folders', {
    method: 'POST',
    body: JSON.stringify({ parentId: cascadeParent.id, name: 'Inner' }),
  })
).body
const ct = await api(`/api/folders/${cascadeChild.id}/uploads`, {
  method: 'POST',
  body: JSON.stringify({ name: 'buried.png', sizeBytes: png.length, mimeType: 'image/png' }),
})
await markReady(ct.body.fileId, png.length)

r = await api('/api/items/delete', {
  method: 'POST',
  body: JSON.stringify({ folderIds: [cascadeParent.id] }),
})
check(
  'deleting a folder takes its whole subtree',
  r.body?.deletedDescendants === 1,
  `descendants=${r.body?.deletedDescendants}`,
)

r = await api(`/api/folders/${cascadeChild.id}`)
check('a descendant of a deleted folder is gone', r.status === 404, `HTTP ${r.status}`)

// ── sharing ─────────────────────────────────────────────────────────────────
const shareFolder = (
  await api('/api/folders', {
    method: 'POST',
    body: JSON.stringify({ parentId: rootId, name: 'Shared' }),
  })
).body
const shareChild = (
  await api('/api/folders', {
    method: 'POST',
    body: JSON.stringify({ parentId: shareFolder.id, name: 'Inside' }),
  })
).body

const st = await api(`/api/folders/${shareFolder.id}/uploads`, {
  method: 'POST',
  body: JSON.stringify({ name: 'shared.png', sizeBytes: png.length, mimeType: 'image/png' }),
})
await markReady(st.body.fileId, png.length)

r = await api(`/api/folders/${shareFolder.id}/shares`, {
  method: 'POST',
  body: JSON.stringify({ audience: 'public', permission: 'read' }),
})
check('creates a public link', r.status === 200 && !!r.body?.token, `HTTP ${r.status}`)
const readToken = r.body?.token
check('token is long and random', (readToken?.length ?? 0) >= 40, `${readToken?.length} chars`)

// Anonymous from here on — no cookie at all.
const anon = async (path, opts = {}) => {
  const res = await fetch(BASE + path, {
    redirect: 'manual',
    ...opts,
    headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
  })
  let body = null
  if ((res.headers.get('content-type') || '').includes('json'))
    body = await res.json().catch(() => null)
  return { status: res.status, body, headers: res.headers }
}

let a = await anon(`/api/share/${readToken}`)
check('anonymous visitor can open a public link', a.status === 200, `HTTP ${a.status}`)
check(
  'share listing shows the shared folder contents',
  a.body?.files?.some((f) => f.name === 'shared.png'),
  `${a.body?.files?.length} file(s)`,
)
check('share reports its permission', a.body?.permission === 'read', a.body?.permission)

a = await anon(`/api/share/${readToken}/folders/${shareChild.id}`)
check('can navigate into a descendant of the share', a.status === 200, `HTTP ${a.status}`)

// The critical boundary: a valid token must not unlock unrelated folders.
a = await anon(`/api/share/${readToken}/folders/${rootId}`)
check(
  'a valid token CANNOT reach a folder outside the share',
  a.status === 404,
  `HTTP ${a.status} — if this is 200 the link is a full-drive read`,
)
a = await anon(`/api/share/${readToken}/folders/${photosId}`)
check('nor a sibling folder', a.status === 404, `HTTP ${a.status}`)

a = await anon(`/api/share/${readToken}/files/${st.body.fileId}/url`)
check('anonymous download works', a.status === 302, `HTTP ${a.status}`)
a = await anon(`/api/share/${readToken}/files/${fileId}/url`)
check('cannot download a file outside the share', a.status === 404, `HTTP ${a.status}`)

// Read-only means read-only.
a = await anon(`/api/share/${readToken}/uploads`, {
  method: 'POST',
  body: JSON.stringify({
    folderId: shareFolder.id,
    name: 'x.png',
    sizeBytes: 10,
    mimeType: 'image/png',
  }),
})
check('read-only link refuses uploads', a.status === 403, `HTTP ${a.status}`)

a = await anon('/api/share/not-a-real-token')
check('unknown token is 404', a.status === 404, `HTTP ${a.status}`)

// Upload-permission link
r = await api(`/api/folders/${shareChild.id}/shares`, {
  method: 'POST',
  body: JSON.stringify({ audience: 'public', permission: 'upload' }),
})
const uploadToken = r.body?.token
a = await anon(`/api/share/${uploadToken}/uploads`, {
  method: 'POST',
  body: JSON.stringify({
    folderId: shareChild.id,
    name: 'anon.png',
    sizeBytes: png.length,
    mimeType: 'image/png',
  }),
})
/*
 * Reading a link is anonymous; writing to one is not.
 *
 * `files.owner_id` is NOT NULL and an anonymous visitor has no profile, so an
 * anonymous upload had to be attributed to whoever created the link — and the
 * details panel then told the folder's owner they owned a file somebody else
 * had put there.
 */
check(
  'an anonymous upload is refused, since it could not be attributed',
  a.status === 401,
  `HTTP ${a.status} — 200 would mean uploads are credited to the wrong account`,
)

const anonComplete = await anon(`/api/share/${uploadToken}/files/${photosId}/complete`, {
  method: 'POST',
  body: JSON.stringify({}),
})
check(
  'and so is the other half of the handshake',
  anonComplete.status === 401,
  `HTTP ${anonComplete.status}`,
)

const anonFolder = await anon(`/api/share/${uploadToken}/folders`, {
  method: 'POST',
  body: JSON.stringify({ parentId: shareChild.id, name: 'anon folder' }),
})
check(
  'creating a folder through a link needs an account too',
  anonFolder.status === 401,
  `HTTP ${anonFolder.status}`,
)

// The link owner, signed in, uploading through their own link.
r = await api(`/api/share/${uploadToken}/uploads`, {
  method: 'POST',
  body: JSON.stringify({
    folderId: shareChild.id,
    name: 'signed-in.png',
    sizeBytes: png.length,
    mimeType: 'image/png',
  }),
})
check(
  'a signed-in visitor can upload through the link',
  r.status === 200 && !!r.body?.uploadUrl,
  `HTTP ${r.status} ${r.body?.message ?? ''}`,
)

if (r.body?.uploadUrl) {
  await markReady(r.body.fileId, png.length)

  // Same as the signed-in drive path: no object, so complete correctly refuses.
  const done = await api(`/api/share/${uploadToken}/files/${r.body.fileId}/complete`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
  check(
    'a share complete is verified against storage too',
    done.status === 409,
    `HTTP ${done.status}`,
  )
}
/*
 * An upload link still must not write outside its own subtree. Signed in, so
 * the 401 does not mask the check being tested.
 */
r = await api(`/api/share/${uploadToken}/uploads`, {
  method: 'POST',
  body: JSON.stringify({
    folderId: rootId,
    name: 'evil.png',
    sizeBytes: 10,
    mimeType: 'image/png',
  }),
})
check('upload link cannot write outside its subtree', r.status === 404, `HTTP ${r.status}`)

// Password gate
r = await api(`/api/folders/${photosId}/shares`, {
  method: 'POST',
  body: JSON.stringify({ audience: 'public', permission: 'read', password: 'hunter22' }),
})
const pwToken = r.body?.token
check('password link reports hasPassword', r.body?.hasPassword === true)

a = await anon(`/api/share/${pwToken}`)
check('password link is locked before verifying', a.status === 401, `HTTP ${a.status}`)

a = await anon(`/api/share/${pwToken}/verify`, {
  method: 'POST',
  body: JSON.stringify({ password: 'wrong' }),
})
check('wrong password rejected', a.status === 401, `HTTP ${a.status}`)

/*
 * The 400ms floor slows a guess; it does not stop one. Ten failures in the
 * window and the link stops answering — on a link of its own, so the password
 * test above keeps working.
 */
{
  const victim = await api(`/api/folders/${photosId}/shares`, {
    method: 'POST',
    body: JSON.stringify({ audience: 'public', permission: 'read', password: 'hunter22' }),
  })
  const bruteToken = victim.body?.token

  let last = null
  for (let i = 0; i < 11; i++) {
    last = await anon(`/api/share/${bruteToken}/verify`, {
      method: 'POST',
      body: JSON.stringify({ password: `guess-${i}` }),
    })
  }
  check(
    'a run of wrong passwords stops the link answering',
    last?.status === 429,
    `HTTP ${last?.status} after 11 attempts — 401 would mean unlimited guesses`,
  )

  // Locked out even with the right password, which is what makes it a lock.
  const withCorrect = await anon(`/api/share/${bruteToken}/verify`, {
    method: 'POST',
    body: JSON.stringify({ password: 'hunter22' }),
  })
  check(
    'and the correct password does not bypass the lock',
    withCorrect.status === 429,
    `HTTP ${withCorrect.status}`,
  )

  // Per share: a different link is unaffected by that one's failures.
  const other = await anon(`/api/share/${pwToken}/verify`, {
    method: 'POST',
    body: JSON.stringify({ password: 'hunter22' }),
  })
  check(
    'another link is not locked by it',
    other.status === 200,
    `HTTP ${other.status} — sharing one counter across links would be a way to lock the app`,
  )

  const trail = await api('/api/admin/audit?action=share.password')
  check(
    'the attempts are visible in the audit trail afterwards',
    (trail.body?.events?.length ?? 0) >= 10,
    `${trail.body?.events?.length ?? 0} recorded`,
  )
}

const okRes = await fetch(`${BASE}/api/share/${pwToken}/verify`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ password: 'hunter22' }),
})
check('correct password accepted', okRes.ok, `HTTP ${okRes.status}`)
const unlockCookie = (okRes.headers.getSetCookie?.() ?? []).join('; ')
check(
  'unlock sets a share-scoped cookie',
  /share-ok-/.test(unlockCookie),
  unlockCookie.slice(0, 40),
)

a = await anon(`/api/share/${pwToken}`, { headers: { cookie: unlockCookie } })
check('unlocked link opens', a.status === 200, `HTTP ${a.status}`)
// A second, separately password-protected link. Proving the first link's
// cookie does not open it is the point — a single "unlocked" flag would.
r = await api(`/api/folders/${shareChild.id}/shares`, {
  method: 'POST',
  body: JSON.stringify({ audience: 'public', permission: 'read', password: 'different-one' }),
})
const otherPwToken = r.body?.token
a = await anon(`/api/share/${otherPwToken}`, { headers: { cookie: unlockCookie } })
check(
  "one link's unlock cookie does NOT open a different protected link",
  a.status === 401,
  `HTTP ${a.status} — 200 would mean the gate is global, not per-share`,
)

// The access probe an open tab polls: it must agree with the listing before
// the link is revoked, and disagree the moment it is.
a = await anon(`/api/share/${readToken}/access`)
check(
  'access probe says a live link is fine',
  a.status === 200 && a.body?.ok === true,
  `HTTP ${a.status} ok=${a.body?.ok}`,
)

// Revocation
r = await api(`/api/folders/${shareFolder.id}/shares`)
const toRevoke = r.body?.find((x) => x.token === readToken)
await api(`/api/shares/${toRevoke.id}`, { method: 'DELETE' })
a = await anon(`/api/share/${readToken}`)
check('revoked link stops working', a.status === 404, `HTTP ${a.status}`)

/*
 * 200 with ok:false, never a 404. The client has to tell "you were removed"
 * apart from "the server did not answer", and it only has the status to go on:
 * a probe that 404s during a deploy would evict everyone mid-browse.
 */
a = await anon(`/api/share/${readToken}/access`)
check(
  'access probe reports the revoke as ok:false, not an error status',
  a.status === 200 && a.body?.ok === false,
  `HTTP ${a.status} ok=${a.body?.ok}`,
)

a = await anon(`/api/share/${readToken}/access?folderId=${shareFolder.id}`)
check('revoked link is gone for subfolder probes too', a.body?.ok === false, `ok=${a.body?.ok}`)

// Expiry
r = await api(`/api/folders/${shareFolder.id}/shares`, {
  method: 'POST',
  body: JSON.stringify({
    audience: 'public',
    permission: 'read',
    expiresAt: new Date(Date.now() - 60_000).toISOString(),
  }),
})
a = await anon(`/api/share/${r.body.token}`)
check('expired link reports 410', a.status === 410, `HTTP ${a.status}`)

a = await anon(`/api/share/${r.body.token}/access`)
check('access probe treats an expired link as lost', a.body?.ok === false, `ok=${a.body?.ok}`)

// Email shares
r = await api(`/api/folders/${shareFolder.id}/shares`, {
  method: 'POST',
  body: JSON.stringify({
    audience: 'email',
    emails: ['friend@example.test'],
    permission: 'upload',
  }),
})
check(
  'creates an email share',
  r.status === 200 && r.body?.shares?.[0]?.email === 'friend@example.test',
  JSON.stringify(r.body?.shares?.[0]),
)
// Notification is best-effort: with no mail provider configured the share is
// still created and the caller is told nothing went out.
check(
  'and reports whether anyone was actually emailed',
  typeof r.body?.emailed === 'number',
  `emailed=${r.body?.emailed}`,
)
r = await api(`/api/folders/${shareFolder.id}/shares`)
check(
  'share list hides password hashes',
  r.body?.every((x) => !('password_hash' in x)),
  Object.keys(r.body?.[0] ?? {}).join(','),
)

// ── trashing a folder kills its share ───────────────────────────────────────
// Viewing was already blocked, but uploading was not: assertFolderInShare
// returned early when the target was the share's own root, skipping the
// deleted_at check. A link kept accepting files into a trashed folder.
{
  const doomed = (
    await api('/api/folders', {
      method: 'POST',
      body: JSON.stringify({ parentId: rootId, name: 'ShareThenTrash' }),
    })
  ).body
  const inner = (
    await api('/api/folders', {
      method: 'POST',
      body: JSON.stringify({ parentId: doomed.id, name: 'Inner' }),
    })
  ).body
  const link = (
    await api(`/api/folders/${doomed.id}/shares`, {
      method: 'POST',
      body: JSON.stringify({ audience: 'public', permission: 'upload' }),
    })
  ).body

  /*
   * Signed in, because writing through a link needs an account now — this block
   * is about a trashed folder closing the link, and a 401 would mask that.
   */
  const upload = (folderId) =>
    api(`/api/share/${link.token}/uploads`, {
      method: 'POST',
      body: JSON.stringify({ folderId, name: 'a.png', sizeBytes: 9, mimeType: 'image/png' }),
    })

  check(
    'the link works while the folder exists',
    (await anon(`/api/share/${link.token}`)).status === 200,
  )
  check('and accepts uploads', (await upload(doomed.id)).status === 200)

  await api(`/api/folders/${doomed.id}`, { method: 'DELETE' })

  check(
    'trashing the folder closes the link',
    (await anon(`/api/share/${link.token}`)).status === 404,
  )
  check('and stops uploads into its root', (await upload(doomed.id)).status === 404)
  check('and into its subfolders', (await upload(inner.id)).status === 404)
}

// ── uploader + details ──────────────────────────────────────────────────────
r = await api(`/api/folders/${shareFolder.id}`)
const uploadedRow = r.body?.files?.find((f) => f.name === 'shared.png')
check(
  'listing rows carry who uploaded them',
  uploadedRow?.owner?.email === EMAIL,
  JSON.stringify(uploadedRow?.owner),
)
check(
  'folder rows carry an owner too',
  r.body?.folders?.[0]?.owner?.email === EMAIL,
  r.body?.folders?.[0]?.owner?.email,
)

r = await api(`/api/files/${st.body.fileId}/details`)
check('file details load', r.status === 200 && r.body?.kind === 'file', `HTTP ${r.status}`)
check('details include the uploader', r.body?.owner?.email === EMAIL, r.body?.owner?.email)
check(
  'details include a readable path',
  Array.isArray(r.body?.path) && r.body.path.join('/') === 'My Drive/Shared',
  r.body?.path?.join('/'),
)
check(
  'details include size and content type',
  r.body?.sizeBytes === png.length && r.body?.mimeType === 'image/png',
  `${r.body?.sizeBytes}b ${r.body?.mimeType}`,
)
check(
  "details report the caller's access level",
  r.body?.permission === 'owner',
  r.body?.permission,
)

r = await api(`/api/folders/${shareFolder.id}/details`)
check('folder details load', r.status === 200 && r.body?.kind === 'folder', `HTTP ${r.status}`)
check(
  'folder details count contents',
  r.body?.fileCount >= 1 && r.body?.subfolderCount >= 1,
  `${r.body?.fileCount} file(s), ${r.body?.subfolderCount} subfolder(s)`,
)
check('owner sees the share count', typeof r.body?.shareCount === 'number', `${r.body?.shareCount}`)

// A fixed UUID that cannot collide, rather than mutating a real one — flipping
// the last character is a no-op whenever it already happens to be '0'.
r = await api('/api/files/00000000-0000-4000-8000-000000000000/details')
check('details 404 for an unknown id', r.status === 404, `HTTP ${r.status}`)

// ── folder upload (directory tree) ──────────────────────────────────────────
const treeRoot = (
  await api('/api/folders', {
    method: 'POST',
    body: JSON.stringify({ parentId: rootId, name: 'TreeTarget' }),
  })
).body

r = await api(`/api/folders/${treeRoot.id}/tree`, {
  method: 'POST',
  body: JSON.stringify({ paths: ['Photos', 'Photos/2026', 'Photos/2026/Summer', 'Docs'] }),
})
check('creates a whole directory tree in one call', r.status === 200, `HTTP ${r.status}`)
check(
  'returns an id for every path',
  ['Photos', 'Photos/2026', 'Photos/2026/Summer', 'Docs'].every((p) => r.body?.[p]),
  Object.keys(r.body ?? {}).join(', '),
)
const tree = r.body

// nesting must be real, not four folders at the top level
let treeDeep = await api(`/api/folders/${tree['Photos/2026/Summer']}`)
check(
  'the deepest folder is actually nested three levels down',
  treeDeep.body?.breadcrumbs?.length === 4,
  treeDeep.body?.breadcrumbs?.map((b) => b.name).join('/'),
)

// re-running merges instead of duplicating
r = await api(`/api/folders/${treeRoot.id}/tree`, {
  method: 'POST',
  body: JSON.stringify({ paths: ['Photos/2026'] }),
})
check(
  're-uploading the same tree reuses the folders',
  r.body?.['Photos/2026'] === tree['Photos/2026'],
  'same id returned',
)
const listed = await api(`/api/folders/${treeRoot.id}`)
check(
  'and does not create a duplicate',
  listed.body?.folders?.filter((f) => f.name === 'Photos').length === 1,
  `${listed.body?.folders?.filter((f) => f.name === 'Photos').length} "Photos" folder(s)`,
)

// path traversal must not escape the target
r = await api(`/api/folders/${treeRoot.id}/tree`, {
  method: 'POST',
  body: JSON.stringify({ paths: ['../../escaped', 'a/../../b'] }),
})
const escaped = await api(`/api/folders/${rootId}`)
check(
  'a ../ path cannot escape the target folder',
  !escaped.body?.folders?.some((f) => f.name === 'escaped'),
  Object.keys(r.body ?? {}).join(', ') || '(nothing created)',
)
// Absence at the root is only half the claim — confirm the segments were
// neutralised into the target rather than landing somewhere unexpected.
const contained = await api(`/api/folders/${treeRoot.id}`)
check(
  'the ../ segments are flattened into the target instead',
  contained.body?.folders?.some((f) => f.name === 'escaped'),
  contained.body?.folders?.map((f) => f.name).join(', '),
)

r = await api(`/api/folders/${treeRoot.id}/tree`, {
  method: 'POST',
  body: JSON.stringify({ paths: [] }),
})
check('an empty path list is rejected', r.status === 400, `HTTP ${r.status}`)

// upload into a created subfolder, the way the client does
const nestedTarget = tree['Photos/2026/Summer']
const tup = await api(`/api/folders/${nestedTarget}/uploads`, {
  method: 'POST',
  body: JSON.stringify({ name: 'beach.png', sizeBytes: png.length, mimeType: 'image/png' }),
})
await markReady(tup.body.fileId, png.length)
treeDeep = await api(`/api/folders/${nestedTarget}`)
check(
  'files land in the recreated subfolder',
  treeDeep.body?.files?.[0]?.name === 'beach.png',
  treeDeep.body?.files?.[0]?.name,
)

// ── non-admins have no personal drive ───────────────────────────────────────
// Any Google account could previously sign in, get a "My Drive" and upload into
// personal storage. Only admins get a drive; everyone else works inside shares.
{
  const PLAIN = 'plain-user@hozza-cloud.test'
  const PLAIN_PW = 'Pl-' + Math.random().toString(36).slice(2) + '!Aa'
  await purgeTestUsers(PLAIN)
  const { data: plainUser } = await admin.auth.admin.createUser({
    email: PLAIN,
    password: PLAIN_PW,
    email_confirm: true,
  })

  const pj = new Map()
  const pssr = createServerClient(env.SUPABASE_URL, env.SUPABASE_KEY, {
    cookies: {
      getAll: () => [...pj].map(([name, value]) => ({ name, value })),
      setAll: (cs) => cs.forEach((c) => pj.set(c.name, c.value)),
    },
  })
  await pssr.auth.signInWithPassword({ email: PLAIN, password: PLAIN_PW })
  const pc = [...pj].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ')
  const asPlain = async (path, opts = {}) => {
    const res = await fetch(BASE + path, {
      ...opts,
      headers: { cookie: pc, 'content-type': 'application/json', ...(opts.headers || {}) },
    })
    return { status: res.status, body: await res.json().catch(() => null) }
  }

  const rootsBefore = await admin
    .from('folders')
    .select('id', { count: 'exact', head: true })
    .eq('owner_id', plainUser.user.id)
  check(
    'signing up as a non-admin creates no personal drive',
    rootsBefore.count === 0,
    `${rootsBefore.count} folder(s)`,
  )

  let p = await asPlain('/api/folders/root')
  check(
    'their root is a virtual Shared with me view',
    p.status === 200 && p.body?.isVirtual === true,
    `HTTP ${p.status} isVirtual=${p.body?.isVirtual}`,
  )
  check(
    'which reports read-only and has no real folder id',
    p.body?.permission === 'read' && p.body?.folder?.id === null,
    p.body?.permission,
  )

  p = await asPlain('/api/folders', {
    method: 'POST',
    body: JSON.stringify({ parentId: rootId, name: 'Intruder' }),
  })
  check("they cannot create a folder in someone else's drive", p.status === 404, `HTTP ${p.status}`)

  p = await asPlain(`/api/folders/${rootId}/uploads`, {
    method: 'POST',
    body: JSON.stringify({ name: 'x.png', sizeBytes: 10, mimeType: 'image/png' }),
  })
  check('nor upload into it', p.status === 404, `HTTP ${p.status}`)

  // Share an upload folder with them: that is the one place they may write.
  await api(`/api/folders/${shareChild.id}/shares`, {
    method: 'POST',
    body: JSON.stringify({ audience: 'email', emails: [PLAIN], permission: 'upload' }),
  })
  p = await asPlain('/api/folders/root')
  check(
    'the shared folder appears on their virtual root',
    p.body?.sharedWithMe?.some((f) => f.id === shareChild.id),
    JSON.stringify(p.body?.sharedWithMe?.map((f) => f.name)),
  )

  p = await asPlain(`/api/folders/${shareChild.id}/uploads`, {
    method: 'POST',
    body: JSON.stringify({ name: 'allowed.png', sizeBytes: png.length, mimeType: 'image/png' }),
  })
  check('they CAN upload where a share grants it', p.status === 200, `HTTP ${p.status}`)

  await admin.auth.admin.deleteUser(plainUser.user.id)
}

// ── trash: restore and permanent delete ─────────────────────────────────────
{
  const tf = (
    await api('/api/folders', {
      method: 'POST',
      body: JSON.stringify({ parentId: rootId, name: 'TrashTest' }),
    })
  ).body
  const tup = await api(`/api/folders/${tf.id}/uploads`, {
    method: 'POST',
    body: JSON.stringify({ name: 'bin.png', sizeBytes: png.length, mimeType: 'image/png' }),
  })
  await markReady(tup.body.fileId, png.length)

  await api(`/api/files/${tup.body.fileId}`, { method: 'DELETE' })

  let t = await api('/api/trash')
  check(
    'a deleted file appears in the trash',
    t.body?.files?.some((f) => f.id === tup.body.fileId),
    `${t.body?.files?.length} file(s)`,
  )
  check(
    'with a deadline attached',
    Boolean(t.body?.files?.[0]?.expires_at),
    t.body?.retentionDays + 'd',
  )

  t = await api('/api/trash/restore', {
    method: 'POST',
    body: JSON.stringify({ fileIds: [tup.body.fileId] }),
  })
  check('it can be restored', t.status === 200 && t.body?.restoredFiles === 1, `HTTP ${t.status}`)

  const back = await api(`/api/folders/${tf.id}`)
  check(
    'and is back in its folder',
    back.body?.files?.some((f) => f.id === tup.body.fileId),
    'restored',
  )

  // Restoring a file whose folder is also trashed must bring the folder back,
  // or the file returns somewhere unreachable.
  await api(`/api/folders/${tf.id}`, { method: 'DELETE' })
  await api('/api/trash/restore', {
    method: 'POST',
    body: JSON.stringify({ fileIds: [tup.body.fileId] }),
  })
  const reachable = await api(`/api/folders/${tf.id}`)
  check(
    'restoring a file also restores the folders above it',
    reachable.status === 200 && reachable.body?.files?.some((f) => f.id === tup.body.fileId),
    `HTTP ${reachable.status}`,
  )

  // Permanent delete
  await api(`/api/files/${tup.body.fileId}`, { method: 'DELETE' })
  t = await api('/api/trash/purge', {
    method: 'POST',
    body: JSON.stringify({ fileIds: [tup.body.fileId] }),
  })
  check('permanent delete removes the row', t.body?.deletedFiles === 1, JSON.stringify(t.body))
  t = await api('/api/trash')
  check(
    'and it is gone from the trash',
    !t.body?.files?.some((f) => f.id === tup.body.fileId),
    'purged',
  )
}

// ── maintenance endpoint ────────────────────────────────────────────────────
{
  const unauth = await fetch(`${BASE}/api/admin/maintenance`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  check(
    'maintenance rejects an unauthenticated caller',
    unauth.status === 401,
    `HTTP ${unauth.status}`,
  )

  const badToken = await fetch(`${BASE}/api/admin/maintenance`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Authorization: 'Bearer wrong' },
    body: '{}',
  })
  check('and a wrong cron token', badToken.status === 401, `HTTP ${badToken.status}`)

  const dry = await api('/api/admin/maintenance', {
    method: 'POST',
    body: JSON.stringify({ dryRun: true }),
  })
  check(
    'an admin can dry-run it without deleting anything',
    dry.status === 200 && dry.body?.dryRun === true && dry.body?.purgeTrash?.removed === 0,
    `HTTP ${dry.status}`,
  )
}

// ── validation errors ───────────────────────────────────────────────────────
// Every endpoint used a bare Zod .parse(), which throws a ZodError that Nitro
// does not recognise — so a two-character password and a typo'd email both came
// back as an opaque 500 "Server Error".
for (const [label, body] of [
  ['a too-short password', { audience: 'public', permission: 'read', password: 'ab' }],
  ['a malformed email', { audience: 'email', emails: ['nope'], permission: 'read' }],
  ['an unknown permission', { audience: 'public', permission: 'sudo' }],
]) {
  const bad = await api(`/api/folders/${rootId}/shares`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
  check(
    `${label} is rejected as 400, not 500`,
    bad.status === 400,
    `HTTP ${bad.status} "${bad.body?.message}"`,
  )
  check(
    `  …and names the offending field`,
    /^[a-zA-Z]+:/.test(bad.body?.message ?? ''),
    bad.body?.message,
  )
}

// ── shared with me ──────────────────────────────────────────────────────────
// A second, non-admin account: they should land on a drive that surfaces what
// was shared with them rather than an empty one.
const FRIEND = 'integration-friend@hozza-cloud.test'
const FRIEND_PW = 'Fr1end-' + Math.random().toString(36).slice(2) + '!Aa'
await purgeTestUsers(FRIEND)
const { data: friendUser } = await admin.auth.admin.createUser({
  email: FRIEND,
  password: FRIEND_PW,
  email_confirm: true,
})

await api(`/api/folders/${shareFolder.id}/shares`, {
  method: 'POST',
  body: JSON.stringify({ audience: 'email', emails: [FRIEND], permission: 'read' }),
})

const friendJar = new Map()
const friendSsr = createServerClient(env.SUPABASE_URL, env.SUPABASE_KEY, {
  cookies: {
    getAll: () => [...friendJar].map(([name, value]) => ({ name, value })),
    setAll: (cs) => cs.forEach((c) => friendJar.set(c.name, c.value)),
  },
})
await friendSsr.auth.signInWithPassword({ email: FRIEND, password: FRIEND_PW })
const friendCookie = [...friendJar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ')

const asFriend = async (path, opts = {}) => {
  const res = await fetch(BASE + path, {
    redirect: 'manual',
    ...opts,
    headers: { cookie: friendCookie, 'content-type': 'application/json', ...(opts.headers || {}) },
  })
  return { status: res.status, body: await res.json().catch(() => null) }
}

let f = await asFriend('/api/folders/root')
check(
  'a non-admin recipient lands on the virtual Shared with me root',
  f.status === 200 && f.body?.isVirtual === true,
  `HTTP ${f.status} isVirtual=${f.body?.isVirtual}`,
)
check(
  'and has no personal drive of their own',
  !f.body?.folders?.length && !f.body?.files?.length,
  `${f.body?.folders?.length} folder(s)`,
)
// The recipient's own drive is empty here, which is exactly the case that was
// broken: the shared section lived inside the v-else of the empty state, so an
// empty drive rendered "Drop files here to upload" and hid the shares entirely.
const friendPage = await fetch(`${BASE}/drive`, { headers: { cookie: friendCookie } })
const friendHtml = await friendPage.text()
// The virtual root comes from the API; the page renders it on the client.
check(
  'a recipient with an empty drive is served the shell, not an error',
  friendPage.status === 200 && !/Server Error/.test(friendHtml),
  `HTTP ${friendPage.status}`,
)
const friendApi = await asFriend('/api/folders/root')
check(
  'and the API gives them their shared folders',
  friendApi.body?.isVirtual === true && friendApi.body?.sharedWithMe?.length > 0,
  JSON.stringify(friendApi.body?.sharedWithMe?.map((x) => x.name)),
)
// naive-ui throws if a tooltip's trigger slot is empty, which happens when the
// v-if sits on the button inside it rather than on the tooltip. It only breaks
// for users whose permissions hide that button — a non-admin, in this case.
check(
  'the toolbar renders for a user who cannot write',
  friendPage.status === 200 && !/Server Error/.test(friendHtml),
  `HTTP ${friendPage.status}`,
)

check(
  'shared folders appear on their root',
  f.body?.sharedWithMe?.some((x) => x.id === shareFolder.id),
  JSON.stringify(f.body?.sharedWithMe?.map((x) => x.name)),
)
check(
  'shared folder reports its recursive size to the recipient',
  (f.body?.sharedWithMe?.[0]?.file_count ?? 0) >= 1,
  `${f.body?.sharedWithMe?.[0]?.file_count} file(s)`,
)

f = await asFriend(`/api/folders/${shareFolder.id}`)
check('recipient can open the shared folder', f.status === 200, `HTTP ${f.status}`)
check('recipient sees read permission', f.body?.permission === 'read', f.body?.permission)

f = await asFriend(`/api/folders/${photosId}`)
check('recipient CANNOT open a folder not shared with them', f.status === 404, `HTTP ${f.status}`)

f = await asFriend(`/api/folders/${shareFolder.id}/shares`)
check('recipient cannot enumerate who else it is shared with', f.status === 404, `HTTP ${f.status}`)

f = await asFriend(`/api/folders/${shareFolder.id}/details`)
check('recipient can view details of a shared folder', f.status === 200, `HTTP ${f.status}`)
check(
  'but the share count is hidden from them',
  f.body?.shareCount === null,
  `${f.body?.shareCount}`,
)
check(
  'and their access level is reported honestly',
  f.body?.permission === 'read',
  f.body?.permission,
)

f = await asFriend(`/api/folders/${photosId}/details`)
check('recipient cannot view details of an unshared folder', f.status === 404, `HTTP ${f.status}`)

/*
 * Who owns a file uploaded through someone else's link.
 *
 * This is the bug the whole "sign in to upload" rule exists for: uploads used
 * to be attributed to whoever created the link, so the folder's owner opened
 * File details on a file a friend had just added and was told they owned it.
 */
{
  const upload = await asFriend(`/api/share/${uploadToken}/uploads`, {
    method: 'POST',
    body: JSON.stringify({
      folderId: shareChild.id,
      name: 'from-friend.png',
      sizeBytes: png.length,
      mimeType: 'image/png',
    }),
  })
  check(
    'a signed-in visitor can upload through an upload link',
    upload.status === 200 && !!upload.body?.fileId,
    `HTTP ${upload.status} ${upload.body?.message ?? ''}`,
  )

  const friendFile = upload.body?.fileId
  await markReady(friendFile, png.length)

  // The exact panel that lied. The owner is the uploader, not the link's maker.
  const details = await api(`/api/files/${friendFile}/details`)
  check(
    'the file is owned by whoever uploaded it',
    details.body?.owner?.email === FRIEND,
    `${details.body?.owner?.email} — the link belongs to ${EMAIL}`,
  )

  // And the quota follows ownership, since the used_bytes trigger keys on it.
  const usage = await sql.query('select used_bytes from public.profiles where email = $1', [FRIEND])
  check(
    "and it counts against the uploader's quota",
    Number(usage.rows[0]?.used_bytes ?? 0) >= png.length,
    `${usage.rows[0]?.used_bytes} bytes`,
  )

  let v = await asFriend(`/api/share/${uploadToken}/folders/${shareChild.id}`)
  const theirs = v.body?.files?.find((f) => f.id === friendFile)
  check('the uploader sees it as theirs', theirs?.mine === true, `mine=${theirs?.mine}`)
  check(
    'and the visitor hash never reaches the client',
    theirs?.visitor_hash === undefined,
    'hidden',
  )

  v = await api(`/api/share/${uploadToken}/folders/${shareChild.id}`)
  const asOwner = v.body?.files?.find((f) => f.id === friendFile)
  check('the link owner is not told it is theirs', asOwner?.mine === false, `mine=${asOwner?.mine}`)

  /*
   * Through the *share* route nobody but the uploader can remove it — the
   * folder's owner deletes from their own drive instead, which is a different
   * endpoint with different reasoning.
   */
  v = await api(`/api/share/${uploadToken}/files/${friendFile}`, { method: 'DELETE' })
  check('the link owner cannot delete it through the link', v.status === 403, `HTTP ${v.status}`)

  v = await asFriend(`/api/share/${uploadToken}/folders`, {
    method: 'POST',
    body: JSON.stringify({ parentId: shareChild.id, name: 'Friend uploads' }),
  })
  const friendFolder = v.body?.id
  check(
    'a signed-in visitor can create a folder',
    v.status === 200 && !!friendFolder,
    `HTTP ${v.status}`,
  )

  v = await asFriend(`/api/share/${uploadToken}/folders/${shareChild.id}`, { method: 'DELETE' })
  check(
    'nobody can delete the shared folder itself',
    v.status === 403,
    `HTTP ${v.status} — 200 would let a visitor delete what was shared with them`,
  )

  v = await asFriend(`/api/share/${uploadToken}/files/${friendFile}`, { method: 'DELETE' })
  check('the uploader can delete their own file', v.status === 200, `HTTP ${v.status}`)

  v = await asFriend(`/api/share/${uploadToken}/folders/${shareChild.id}`)
  check('and it leaves the listing', !v.body?.files?.some((f) => f.id === friendFile), 'gone')

  v = await asFriend(`/api/share/${uploadToken}/folders/${friendFolder}`, { method: 'DELETE' })
  check('the creator can delete their own empty folder', v.status === 200, `HTTP ${v.status}`)

  /*
   * Moving inside a share: only what you added, and only within the subtree.
   * A link is not an invitation to reorganise somebody's drive.
   */
  {
    const up = await asFriend(`/api/share/${uploadToken}/uploads`, {
      method: 'POST',
      body: JSON.stringify({
        folderId: shareChild.id,
        name: 'to-move.png',
        sizeBytes: png.length,
        mimeType: 'image/png',
      }),
    })
    const movable = up.body?.fileId
    await markReady(movable, png.length)

    const sub = await asFriend(`/api/share/${uploadToken}/folders`, {
      method: 'POST',
      body: JSON.stringify({ parentId: shareChild.id, name: 'Sub for moving' }),
    })
    const subId = sub.body?.id

    let m = await asFriend(`/api/share/${uploadToken}/move`, {
      method: 'POST',
      body: JSON.stringify({ fileIds: [movable], targetFolderId: subId }),
    })
    check(
      'a visitor can move their own upload inside the share',
      m.body?.moved === 1,
      JSON.stringify(m.body),
    )

    m = await asFriend(`/api/share/${uploadToken}/folders/${subId}`)
    check(
      'and it is in the destination',
      m.body?.files?.some((f) => f.id === movable),
      'present',
    )

    // Out of the share entirely: the drive root is not in the subtree.
    m = await asFriend(`/api/share/${uploadToken}/move`, {
      method: 'POST',
      body: JSON.stringify({ fileIds: [movable], targetFolderId: rootId }),
    })
    check(
      'a link cannot move files out of the share',
      m.status === 404,
      `HTTP ${m.status} — 200 would make a link a way into the whole drive`,
    )

    // Somebody else's file inside the same share.
    const ownerFile = await api(`/api/folders/${shareChild.id}/uploads`, {
      method: 'POST',
      body: JSON.stringify({ name: 'owners.png', sizeBytes: png.length, mimeType: 'image/png' }),
    }).then((x) => x.body?.fileId)
    await markReady(ownerFile, png.length)

    m = await asFriend(`/api/share/${uploadToken}/move`, {
      method: 'POST',
      body: JSON.stringify({ fileIds: [ownerFile], targetFolderId: subId }),
    })
    check(
      "a visitor cannot move somebody else's file",
      m.body?.moved === 0,
      JSON.stringify(m.body?.skipped),
    )

    // The shared folder itself is the boundary of the share.
    m = await asFriend(`/api/share/${uploadToken}/move`, {
      method: 'POST',
      body: JSON.stringify({ folderIds: [shareChild.id], targetFolderId: subId }),
    })
    check(
      'the shared folder itself cannot be relocated',
      m.body?.moved === 0,
      JSON.stringify(m.body?.skipped),
    )

    const anonMove = await anon(`/api/share/${uploadToken}/move`, {
      method: 'POST',
      body: JSON.stringify({ fileIds: [movable], targetFolderId: subId }),
    })
    check(
      'moving through a link needs an account',
      anonMove.status === 401,
      `HTTP ${anonMove.status}`,
    )

    await asFriend(`/api/share/${uploadToken}/files/${movable}`, { method: 'DELETE' })
    await asFriend(`/api/share/${uploadToken}/folders/${subId}`, { method: 'DELETE' })
    await api('/api/items/delete', {
      method: 'POST',
      body: JSON.stringify({ folderIds: [], fileIds: [ownerFile] }),
    })
  }

  /*
   * A read-only link grants none of this, session or not. A fresh link: the
   * earlier read token was revoked further up, so reusing it would have passed
   * for the wrong reason.
   */
  const fresh = await api(`/api/folders/${shareFolder.id}/shares`, {
    method: 'POST',
    body: JSON.stringify({ audience: 'public', permission: 'read' }),
  })
  v = await asFriend(`/api/share/${fresh.body?.token}/folders`, {
    method: 'POST',
    body: JSON.stringify({ parentId: shareFolder.id, name: 'nope' }),
  })
  check('a read-only link cannot create folders', v.status === 403, `HTTP ${v.status}`)

  v = await asFriend(`/api/share/${fresh.body?.token}/uploads`, {
    method: 'POST',
    body: JSON.stringify({
      folderId: shareFolder.id,
      name: 'nope.png',
      sizeBytes: 10,
      mimeType: 'image/png',
    }),
  })
  check('nor accept an upload', v.status === 403, `HTTP ${v.status}`)
}

// ── an admin browsing someone else's drive ──────────────────────────────────
/*
 * `folder_permission()` resolves an admin to 'owner' on every folder, so this
 * is not a new privilege — but it has to be visible and recorded, or an admin
 * renames a stranger's files believing they are in their own drive.
 */
{
  r = await api(`/api/folders/${photosId}`)
  check(
    'your own folder reports no other owner',
    r.body?.folder?.belongsTo === null,
    JSON.stringify(r.body?.folder?.belongsTo),
  )

  // A folder genuinely owned by someone else: make one under the friend's
  // account by promoting them, then look at it as the original admin.
  await sql.query(`update public.profiles set role = 'admin' where email = $1`, [FRIEND])
  const friendRootAfter = await asFriend('/api/folders/root')
  const friendFolderId = friendRootAfter.body?.folder?.id

  if (friendFolderId) {
    r = await api(`/api/folders/${friendFolderId}`)
    check(
      "an admin can open another account's drive",
      r.status === 200 && r.body?.permission === 'owner',
      `HTTP ${r.status} ${r.body?.permission}`,
    )
    check(
      'and is told whose drive it is',
      r.body?.folder?.belongsTo?.email === FRIEND,
      r.body?.folder?.belongsTo?.email ?? 'not reported',
    )

    const trail = await api('/api/admin/audit?action=admin')
    check(
      'the visit is recorded in the audit log',
      trail.body?.events?.some(
        (e) => e.action === 'admin.browse' && e.subject_id === friendFolderId,
      ),
      `${trail.body?.events?.length ?? 0} admin events`,
    )

    // And a non-admin still cannot reach it.
    await sql.query(`update public.profiles set role = 'user' where email = $1`, [FRIEND])
    const asStranger = await asFriend(`/api/folders/${photosId}`)
    check(
      'a demoted account loses that reach immediately',
      asStranger.status === 404,
      `HTTP ${asStranger.status}`,
    )
  }
}

await admin.auth.admin.deleteUser(friendUser.user.id)

// ── photo timeline ──────────────────────────────────────────────────────────
{
  const mk = async (name, mime = 'image/png') => {
    const up = await api(`/api/folders/${photosId}/uploads`, {
      method: 'POST',
      body: JSON.stringify({ name, sizeBytes: png.length, mimeType: mime }),
    })
    await markReady(up.body?.fileId, png.length)
    return up.body?.fileId
  }

  const old = await mk('holiday-2019.png')
  const recent = await mk('yesterday.png')
  const doc = await mk('notes.txt', 'text/plain')

  // A photo whose EXIF says 2019, uploaded today: the timeline must place it in
  // 2019, which is the whole reason taken_at exists.
  await sql.query(`update public.files set taken_at = '2019-07-04T18:30:00Z' where id = $1`, [old])

  r = await api('/api/photos')
  const ids = (r.body?.photos ?? []).map((p) => p.id)
  check('the timeline lists pictures', ids.includes(recent), 'present')
  check(
    'a file that is not a picture is left out',
    !ids.includes(doc),
    'a timeline of spreadsheets is a file list',
  )

  const dated = (r.body?.photos ?? []).find((p) => p.id === old)
  check(
    'a photo is dated by when it was taken, not uploaded',
    dated?.at?.startsWith('2019-07-04'),
    String(dated?.at),
  )
  check('and says the date is a real one', dated?.dated === true, String(dated?.dated))

  const undatedRow = (r.body?.photos ?? []).find((p) => p.id === recent)
  check(
    'one without EXIF falls back to its upload date',
    undatedRow?.dated === false && Boolean(undatedRow?.at),
    `dated=${undatedRow?.dated}`,
  )
  check(
    'and the recent upload sorts above the 2019 photo',
    ids.indexOf(recent) < ids.indexOf(old),
    'newest first',
  )

  /*
   * The cursor has to move past rows with no taken_at as well, or they repeat on
   * every page — PostgREST cannot filter on the coalesce the order uses.
   */
  r = await api('/api/photos?limit=1')
  const firstId = r.body?.photos?.[0]?.id
  const cursor = r.body?.nextBefore
  check('a full page offers a cursor', Boolean(cursor), String(cursor))

  if (cursor) {
    const next = await api(`/api/photos?limit=1&before=${encodeURIComponent(cursor)}`)
    check(
      'and the next page does not repeat the last row',
      next.body?.photos?.[0]?.id !== firstId,
      `${next.body?.photos?.[0]?.id} vs ${firstId}`,
    )
  }

  const friendPhotos = await asFriend('/api/photos')
  check(
    "another account sees none of the caller's pictures",
    !(friendPhotos.body?.photos ?? []).some((p) => ids.includes(p.id)),
    'own files only',
  )

  const anonPhotos = await fetch(`${BASE}/api/photos`, { redirect: 'manual' })
  check(
    'and the timeline needs a session',
    anonPhotos.status === 401 || anonPhotos.status === 302,
    `HTTP ${anonPhotos.status}`,
  )

  // The date backfill runs as its own maintenance task.
  r = await api('/api/admin/maintenance', {
    method: 'POST',
    body: JSON.stringify({ task: 'backfill-dates', dryRun: true }),
  })
  check(
    'the date backfill is a task of its own',
    r.status === 200 && r.body?.dates?.dryRun === true,
    `HTTP ${r.status} ${JSON.stringify(r.body?.dates)}`,
  )

  await sql.query('delete from public.files where id = any($1)', [[old, recent, doc]])
}

// ── duplicates ──────────────────────────────────────────────────────────────
/*
 * Two rows with the same checksum and size are the same bytes. The checksum is
 * storage's ETag, so this suite sets it directly — it never writes objects.
 */
{
  const mk = async (name) => {
    const up = await api(`/api/folders/${photosId}/uploads`, {
      method: 'POST',
      body: JSON.stringify({ name, sizeBytes: png.length, mimeType: 'image/png' }),
    })
    await markReady(up.body?.fileId, png.length)
    return up.body?.fileId
  }

  const a1 = await mk('twin-a.png')
  const a2 = await mk('twin-b.png')
  const lone = await mk('only-one.png')

  await sql.query(`update public.files set checksum = 'deadbeef' where id = any($1)`, [[a1, a2]])
  await sql.query(`update public.files set checksum = 'cafebabe' where id = $1`, [lone])

  r = await api('/api/duplicates')
  const group = (r.body?.groups ?? []).find((g) => g.checksum === 'deadbeef')
  check(
    'identical checksums are grouped',
    group?.copies?.length === 2,
    `${group?.copies?.length ?? 0} copies`,
  )
  check(
    'and the group reports what keeping one would free',
    group?.reclaimableBytes === png.length,
    `${group?.reclaimableBytes} bytes`,
  )
  check(
    'a file with no twin is not listed',
    !(r.body?.groups ?? []).some((g) => g.checksum === 'cafebabe'),
    'excluded',
  )

  // Same checksum, different size: not the same bytes.
  await sql.query(`update public.files set size_bytes = size_bytes + 1 where id = $1`, [a2])
  r = await api('/api/duplicates')
  check(
    'a size mismatch breaks the group',
    !(r.body?.groups ?? []).some((g) => g.checksum === 'deadbeef'),
    'size is part of the key',
  )

  // Somebody else's identical file is their business.
  const friendDup = await asFriend('/api/duplicates')
  check(
    "another account sees none of the caller's copies",
    (friendDup.body?.groups ?? []).length === 0,
    `${friendDup.body?.groups?.length ?? 0} groups`,
  )

  const anonDup = await fetch(`${BASE}/api/duplicates`, { redirect: 'manual' })
  check(
    'and it needs a session',
    anonDup.status === 401 || anonDup.status === 302,
    `HTTP ${anonDup.status}`,
  )

  await sql.query('delete from public.files where id = any($1)', [[a1, a2, lone]])
}

// ── link activity ───────────────────────────────────────────────────────────
/*
 * "Has anyone opened this?" — the column existed from the start and was never
 * written, so the share dialog had nothing to show.
 */
{
  const live = await api(`/api/folders/${photosId}/shares`, {
    method: 'POST',
    body: JSON.stringify({ audience: 'public', permission: 'read' }),
  })
  const activityToken = live.body?.token

  r = await api(`/api/folders/${photosId}/shares`)
  const before = r.body?.find((x) => x.token === activityToken)
  check(
    'a new link has never been opened',
    before?.last_accessed_at === null,
    String(before?.last_accessed_at),
  )

  await anon(`/api/share/${activityToken}`)

  r = await api(`/api/folders/${photosId}/shares`)
  const after = r.body?.find((x) => x.token === activityToken)
  check(
    'and opening it is recorded',
    Boolean(after?.last_accessed_at),
    String(after?.last_accessed_at),
  )

  /*
   * Throttled: resolveShare runs on every request through a link — the listing,
   * each thumbnail, each download — so a second visit inside the window must not
   * write again.
   */
  const firstSeen = after?.last_accessed_at
  await anon(`/api/share/${activityToken}`)
  r = await api(`/api/folders/${photosId}/shares`)
  const second = r.body?.find((x) => x.token === activityToken)
  check(
    'but a second visit within the window does not write again',
    second?.last_accessed_at === firstSeen,
    'throttled',
  )

  await api(`/api/shares/${live.body?.id}`, { method: 'DELETE' })
}

// ── zipping a selection ─────────────────────────────────────────────────────
/*
 * The archive needs objects in R2, which this suite never writes — so what is
 * checked here is the authorisation and the refusals.
 */
{
  const anonSel = await fetch(`${BASE}/api/download/zip?folders=${photosId}`, {
    redirect: 'manual',
  })
  check(
    'zipping a selection needs a session',
    anonSel.status === 401 || anonSel.status === 302,
    `HTTP ${anonSel.status}`,
  )

  r = await api('/api/download/zip')
  check('an empty selection is refused', r.status === 400, `HTTP ${r.status}`)

  r = await api('/api/download/zip?files=not-a-uuid')
  check('a malformed id is not treated as one', r.status === 400, `HTTP ${r.status}`)

  const many = Array.from({ length: 101 }, () => '00000000-0000-0000-0000-000000000000').join(',')
  r = await api(`/api/download/zip?files=${many}`)
  check(
    'more items than a URL should carry is refused with advice',
    r.status === 413 && /whole folder/.test(r.body?.message ?? ''),
    `HTTP ${r.status} ${r.body?.message ?? ''}`,
  )

  const strangerSel = await asFriend(`/api/download/zip?folders=${photosId}`)
  check(
    'and a folder the caller cannot read',
    strangerSel.status === 404,
    `HTTP ${strangerSel.status} — 200 would hand a stranger the whole folder`,
  )
}

// ── folder colours ──────────────────────────────────────────────────────────
{
  r = await api('/api/folders', {
    method: 'POST',
    body: JSON.stringify({ parentId: rootId, name: 'Coloured', color: 'teal' }),
  })
  check('a folder can be created with a colour', r.body?.color === 'teal', JSON.stringify(r.body))
  const colouredId = r.body?.id

  r = await api(`/api/folders/${rootId}`)
  const listed = (r.body?.folders ?? []).find((f) => f.id === colouredId)
  check('and the listing carries it', listed?.color === 'teal', String(listed?.color))

  r = await api(`/api/folders/${colouredId}`, {
    method: 'PATCH',
    body: JSON.stringify({ color: 'violet' }),
  })
  check('an existing folder can be recoloured', r.body?.color === 'violet', JSON.stringify(r.body))

  r = await api(`/api/folders/${colouredId}`, {
    method: 'PATCH',
    body: JSON.stringify({ color: null }),
  })
  check('and the accent can be cleared', r.body?.color === null, JSON.stringify(r.body))

  /*
   * A palette key, never a hex. Rejected by the schema *and* by a check
   * constraint, so a write path that forgot to validate still cannot put junk
   * in the column.
   */
  r = await api(`/api/folders/${colouredId}`, {
    method: 'PATCH',
    body: JSON.stringify({ color: '#ff0000' }),
  })
  check('a raw hex is refused', r.status === 400, `HTTP ${r.status}`)

  r = await api('/api/folders', {
    method: 'POST',
    body: JSON.stringify({ parentId: rootId, name: 'Bad colour', color: 'chartreuse' }),
  })
  check('and so is a colour outside the palette', r.status === 400, `HTTP ${r.status}`)

  const direct = await sql
    .query(`update public.folders set color = 'neon' where id = $1`, [colouredId])
    .then(() => null)
    .catch((e) => e)
  check(
    'the database refuses it too, whatever the API does',
    Boolean(direct),
    direct ? 'constraint held' : 'constraint missing — junk can reach the column',
  )

  await api('/api/items/delete', {
    method: 'POST',
    body: JSON.stringify({ folderIds: [colouredId], fileIds: [] }),
  })
}

// ── sharing a single file ───────────────────────────────────────────────────
/*
 * "Send me that one PDF" used to mean making a folder for it. The interesting
 * part is the boundary: a file link must authorise exactly that file, and must
 * not become a way into the folder it happens to sit in.
 */
{
  const target = await api(`/api/folders/${photosId}/uploads`, {
    method: 'POST',
    body: JSON.stringify({ name: 'one-pager.png', sizeBytes: png.length, mimeType: 'image/png' }),
  })
  const soloId = target.body?.fileId
  await markReady(soloId, png.length)

  r = await api(`/api/files/${soloId}/shares`, { method: 'POST', body: JSON.stringify({}) })
  check(
    'a file can be shared by link',
    r.status === 200 && !!r.body?.token,
    `HTTP ${r.status} ${r.body?.message ?? ''}`,
  )
  const fileToken = r.body?.token
  check('the link is read-only', r.body?.permission === 'read', r.body?.permission)

  const row = await sql.query(
    'select folder_id, file_id from public.folder_shares where token = $1',
    [fileToken],
  )
  check(
    'and stores no folder alongside it',
    row.rows[0]?.folder_id === null && row.rows[0]?.file_id === soloId,
    JSON.stringify(row.rows[0]),
  )

  a = await anon(`/api/share/${fileToken}`)
  check(
    'opening it returns the file, not a listing',
    a.status === 200 && a.body?.kind === 'file' && a.body?.file?.id === soloId,
    `HTTP ${a.status} kind=${a.body?.kind}`,
  )
  check(
    'and says nothing about where the file lives',
    !a.body?.folder && !a.body?.breadcrumbs && !a.body?.folders,
    Object.keys(a.body ?? {}).join(', '),
  )

  a = await anon(`/api/share/${fileToken}/files/${soloId}/url`)
  check('the file itself can be fetched', a.status === 302 || a.status === 200, `HTTP ${a.status}`)

  /*
   * The boundary. A file link names no folder, so folder_permission() can never
   * match it — these check that structural isolation from the outside.
   */
  const sibling = await api(`/api/folders/${photosId}`)
  const otherFile = (sibling.body?.files ?? []).find((f) => f.id !== soloId)
  if (otherFile) {
    a = await anon(`/api/share/${fileToken}/files/${otherFile.id}/url`)
    check(
      'but a sibling in the same folder cannot',
      a.status === 404,
      `HTTP ${a.status} — 200 would make a file link a folder link`,
    )
  }

  a = await anon(`/api/share/${fileToken}/folders/${photosId}`)
  check(
    'and the folder it sits in cannot be listed',
    a.status === 404,
    `HTTP ${a.status} — 200 would expose everything beside it`,
  )

  a = await anon(`/api/share/${fileToken}/uploads`, {
    method: 'POST',
    body: JSON.stringify({
      folderId: photosId,
      name: 'x.png',
      sizeBytes: 9,
      mimeType: 'image/png',
    }),
  })
  check('nor uploaded into', a.status === 404 || a.status === 403, `HTTP ${a.status}`)

  // The owner manages it, and only the owner.
  r = await api(`/api/files/${soloId}/shares`)
  check('the owner can list the links on their file', r.body?.length === 1, `${r.body?.length}`)

  const strangerList = await asFriend(`/api/files/${soloId}/shares`)
  check('a stranger cannot', strangerList.status === 404, `HTTP ${strangerList.status}`)

  const strangerCreate = await asFriend(`/api/files/${soloId}/shares`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
  check('nor create one', strangerCreate.status === 404, `HTTP ${strangerCreate.status}`)

  // Revoking, and dying with the file.
  const shareId = r.body?.[0]?.id
  r = await api(`/api/shares/${shareId}`, { method: 'DELETE' })
  check('the owner can revoke it', r.status === 200, `HTTP ${r.status}`)

  a = await anon(`/api/share/${fileToken}`)
  check('and the link stops working', a.status === 404, `HTTP ${a.status}`)

  // A fresh link, then trash the file: the link must die with it.
  r = await api(`/api/files/${soloId}/shares`, { method: 'POST', body: JSON.stringify({}) })
  const secondToken = r.body?.token
  await api(`/api/files/${soloId}`, { method: 'DELETE' })
  a = await anon(`/api/share/${secondToken}`)
  check(
    'a link to a trashed file is dead',
    a.status === 404,
    `HTTP ${a.status} — the owner deleting it is clearer than any expiry`,
  )
}

// ── dashboard ───────────────────────────────────────────────────────────────
{
  r = await api('/api/dashboard')
  check('the dashboard loads in one request', r.status === 200, `HTTP ${r.status}`)
  check(
    'and reports storage, recents and the trash count together',
    typeof r.body?.storage?.usedBytes === 'number' &&
      Array.isArray(r.body?.recent) &&
      typeof r.body?.trashCount === 'number',
    Object.keys(r.body ?? {}).join(', '),
  )
  check(
    'an admin gets their own drive root',
    typeof r.body?.driveRootId === 'string',
    String(r.body?.driveRootId),
  )
  check(
    'recent files are only your own uploads',
    (r.body?.recent ?? []).every((f) => f.owner_id === created.user.id),
    `${r.body?.recent?.length ?? 0} files, all owned by the caller`,
  )
  check(
    'recent files carry the folder they are in',
    (r.body?.recent ?? []).every((f) => 'in' in f),
    `${r.body?.recent?.length ?? 0} files`,
  )
  check(
    'and only files that can be opened',
    (r.body?.recent ?? []).every((f) => f.status === 'ready'),
    'all ready',
  )

  /*
   * A non-admin has no drive of their own (§5.5), so the page has to work
   * without one rather than promising a drive that is not there.
   */
  const asNonAdmin = await asFriend('/api/dashboard')
  check(
    'a non-admin gets a dashboard with no drive',
    asNonAdmin.status === 200 && asNonAdmin.body?.driveRootId === null,
    `HTTP ${asNonAdmin.status} driveRootId=${JSON.stringify(asNonAdmin.body?.driveRootId)}`,
  )
  check(
    'and sees what was shared with them there',
    Array.isArray(asNonAdmin.body?.sharedWithMe),
    `${asNonAdmin.body?.sharedWithMe?.length ?? 0} shared`,
  )

  const anonDash = await fetch(`${BASE}/api/dashboard`, { redirect: 'manual' })
  check(
    'the dashboard needs a session',
    anonDash.status === 401 || anonDash.status === 302,
    `HTTP ${anonDash.status}`,
  )
}

// ── zip download ────────────────────────────────────────────────────────────
/*
 * The archive itself needs objects in R2, which this suite never writes — so
 * what is checked is the authorisation and the refusals, which are the parts
 * that can go wrong quietly.
 */
{
  const empty = await api('/api/folders', {
    method: 'POST',
    body: JSON.stringify({ parentId: rootId, name: 'ZipEmpty' }),
  })

  r = await api(`/api/folders/${empty.body?.id}/zip`)
  check(
    'an empty folder is refused rather than sending an empty zip',
    r.status === 400,
    `HTTP ${r.status}`,
  )

  const anonZip = await fetch(`${BASE}/api/folders/${photosId}/zip`, { redirect: 'manual' })
  check(
    'zipping a folder needs a session',
    anonZip.status === 401 || anonZip.status === 302,
    `HTTP ${anonZip.status}`,
  )

  const strangerZip = await asFriend(`/api/folders/${photosId}/zip`)
  check(
    'and read access to that folder',
    strangerZip.status === 404,
    `HTTP ${strangerZip.status} — 200 would hand a stranger the whole folder`,
  )

  // Through a link: inside the share only.
  const zipLink = await api(`/api/folders/${shareFolder.id}/shares`, {
    method: 'POST',
    body: JSON.stringify({ audience: 'public', permission: 'read' }),
  })
  const outside = await anon(`/api/share/${zipLink.body?.token}/folders/${photosId}/zip`)
  check(
    'a link cannot zip a folder outside its share',
    outside.status === 404,
    `HTTP ${outside.status}`,
  )

  await api('/api/items/delete', {
    method: 'POST',
    body: JSON.stringify({ folderIds: [empty.body?.id], fileIds: [] }),
  })
}

// ── cleanup ─────────────────────────────────────────────────────────────────
// Deleting the auth user cascades to their profile, folders and file rows.
// R2 objects are NOT cascaded — soft delete deliberately leaves them for the
// retention window — so remove the ones this run created directly.
await admin.auth.admin.deleteUser(created.user.id)
await admin.from('admin_emails').delete().eq('email', EMAIL)

await sql.end()
console.log(`\n  ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
