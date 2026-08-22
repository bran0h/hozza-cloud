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
import { createClient } from '@supabase/supabase-js'
import { createServerClient } from '@supabase/ssr'
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3'

const env = Object.fromEntries(readFileSync('.env', 'utf8').split('\n')
  .filter(l => l.includes('=') && !l.trim().startsWith('#'))
  .map((l) => {
    const i = l.indexOf('=')
    return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]
  }))

const BASE = process.env.APP_URL || 'http://localhost:3216'
const EMAIL = 'integration-probe@hozza-cloud.test'
const PASSWORD = 'Pr0be-' + Math.random().toString(36).slice(2) + '!Aa'

console.log(`\n  \x1b[33mRunning against ${env.SUPABASE_URL} and R2 bucket "${env.NUXT_R2_BUCKET}".\x1b[0m`)
console.log('  \x1b[2mOnly objects this run creates are removed afterwards.\x1b[0m\n')

const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } })

let pass = 0
let fail = 0

const check = (label, ok, extra = '') => {
  const mark = ok ? '\x1b[32mok  \x1b[0m' : '\x1b[31mFAIL\x1b[0m'
  console.log(`  ${mark} ${label}${extra ? '  ' + extra : ''}`)
  if (ok) pass++
  else fail++
}

// clean any leftover from a previous run
const { data: { users } } = await admin.auth.admin.listUsers()
for (const u of users) if (u.email === EMAIL) await admin.auth.admin.deleteUser(u.id)

const { data: created, error: cErr } = await admin.auth.admin.createUser({
  email: EMAIL, password: PASSWORD, email_confirm: true,
  user_metadata: { full_name: 'Integration Probe' },
})
if (cErr) {
  console.error('could not create test user:', cErr.message)
  process.exit(1)
}
check('test user created (auth trigger should make profile + root folder)', !!created.user)

// Let @supabase/ssr serialise the session exactly as the app expects
const jar = new Map()
const ssr = createServerClient(env.SUPABASE_URL, env.SUPABASE_KEY, {
  cookies: {
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    setAll: cs => cs.forEach(c => jar.set(c.name, c.value)),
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
 * Every R2 key this run creates. Cleanup deletes ONLY these.
 *
 * An earlier version listed the bucket and deleted everything under `files/`.
 * That prefix is not "this test's objects", it is *every file every user has
 * ever uploaded* — running the suite wiped real data. Never derive the delete
 * set from a listing; derive it from what you actually created.
 */
const createdKeys = new Set()

function trackFile(fileId) {
  if (!fileId) return fileId
  createdKeys.add(`files/${fileId}/original`)
  createdKeys.add(`files/${fileId}/thumb.webp`)
  return fileId
}

const api = async (path, opts = {}) => {
  const r = await fetch(BASE + path, { redirect: 'manual', ...opts,
    headers: { cookie, 'content-type': 'application/json', ...(opts.headers || {}) } })
  let body = null
  const ct = r.headers.get('content-type') || ''
  if (ct.includes('json')) body = await r.json().catch(() => null)
  return { status: r.status, body, headers: r.headers }
}

// ── the actual flow ─────────────────────────────────────────────────────────
let r = await api('/api/folders/root')
check('GET /api/folders/root', r.status === 200, `HTTP ${r.status} ${r.body?.message ?? ''}`)
check('root folder auto-created by the auth trigger', r.body?.folder?.name === 'My Drive', r.body?.folder?.name)
check('caller is owner of own root', r.body?.permission === 'owner', r.body?.permission)
const rootId = r.body?.folder?.id

r = await api('/api/folders', { method: 'POST', body: JSON.stringify({ parentId: rootId, name: 'Photos' }) })
check('POST /api/folders creates a subfolder', r.status === 200, `HTTP ${r.status} ${r.body?.message ?? ''}`)
const photosId = r.body?.id

r = await api('/api/folders', { method: 'POST', body: JSON.stringify({ parentId: rootId, name: 'photos' }) })
check('duplicate name (case-insensitive) rejected 409', r.status === 409, `HTTP ${r.status} — ${r.body?.message ?? ''}`)

// upload: init -> PUT to R2 -> complete
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFklEQVR4nGP8//8/AzpgYkAD'
  + 'IyOaAAAY7QMFdSpLQwAAAABJRU5ErkJggg==', 'base64')
r = await api(`/api/folders/${photosId}/uploads`, { method: 'POST',
  body: JSON.stringify({ name: 'probe.png', sizeBytes: png.length, mimeType: 'image/png' }) })
trackFile(r.body?.fileId)
check('POST uploads returns a presigned ticket', r.status === 200 && !!r.body?.uploadUrl,
  `HTTP ${r.status} ${r.body?.message ?? ''}`)
const { fileId, uploadUrl, headers: putHeaders } = r.body ?? {}

if (uploadUrl) {
  const put = await fetch(uploadUrl, { method: 'PUT', body: png, headers: putHeaders })
  check('PUT bytes straight to R2', put.ok, `HTTP ${put.status}`)

  // completing before the object exists must fail — the size/HEAD verification
  const bogus = await api(`/api/folders/${photosId}/uploads`, { method: 'POST',
    body: JSON.stringify({ name: 'ghost.png', sizeBytes: 999, mimeType: 'image/png' }) })
  trackFile(bogus.body?.fileId)
  const gr = await api(`/api/files/${bogus.body.fileId}/complete`, { method: 'POST', body: '{}' })
  check('complete without an uploaded object is refused', gr.status === 409,
    `HTTP ${gr.status} — ${gr.body?.message ?? ''}`)

  r = await api(`/api/files/${fileId}/complete`, { method: 'POST',
    body: JSON.stringify({ width: 4, height: 4, hasPreview: false }) })
  check('POST complete marks the file ready', r.status === 200 && r.body?.status === 'ready',
    `HTTP ${r.status} status=${r.body?.status}`)
}

r = await api(`/api/folders/${photosId}`)
check('listing shows the uploaded file', r.body?.files?.some(f => f.name === 'probe.png'),
  `${r.body?.files?.length ?? 0} file(s)`)
check('breadcrumbs resolve', Array.isArray(r.body?.breadcrumbs) && r.body.breadcrumbs.length >= 1,
  JSON.stringify(r.body?.breadcrumbs?.map(b => b.name)))

r = await api(`/api/files/${fileId}/url?variant=original`)
check('GET file url 302s to a presigned R2 URL', r.status === 302
&& /r2\.cloudflarestorage\.com/.test(r.headers.get('location') || ''), `HTTP ${r.status}`)
const loc = r.headers.get('location')
if (loc) {
  const dl = await fetch(loc)
  const bytes = Buffer.from(await dl.arrayBuffer())
  check('downloaded bytes match what was uploaded', bytes.equals(png), `${bytes.length}b vs ${png.length}b`)
}
else check('downloaded bytes match what was uploaded', false, 'no redirect location')

r = await api(`/api/files/${fileId}/url?variant=thumb`)
check('thumb 404s when no preview was made', r.status === 404, `HTTP ${r.status}`)

r = await api('/api/icons')
check('GET /api/icons returns the rule set',
  !!r.body?.rules?.mime_prefix?.image, r.body?.rules?.mime_prefix?.image)

r = await api(`/api/files/${fileId}`, { method: 'PATCH', body: JSON.stringify({ name: 'renamed.png' }) })
check('PATCH renames the file', r.status === 200 && r.body?.name === 'renamed.png', `HTTP ${r.status}`)

r = await api(`/api/files/${fileId}`, { method: 'DELETE' })
check('DELETE soft-deletes the file', r.status === 200, `HTTP ${r.status}`)
r = await api(`/api/folders/${photosId}`)
check('deleted file no longer listed',
  !r.body?.files?.some(f => f.id === fileId),
  `${r.body?.files?.length ?? 0} row(s) remain (the deliberately-failed ghost.png)`)
check('the failed upload is marked failed, not ready',
  r.body?.files?.every(f => f.status !== 'ready' || f.id === fileId),
  r.body?.files?.map(f => `${f.name}=${f.status}`).join(', '))

r = await api(`/api/folders/${rootId}`, { method: 'DELETE' })
check('root folder cannot be deleted', r.status === 400, `HTTP ${r.status} — ${r.body?.message ?? ''}`)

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
trackFile(deep.body.fileId)
await fetch(deep.body.uploadUrl, { method: 'PUT', body: png, headers: deep.body.headers })
await api(`/api/files/${deep.body.fileId}/complete`, { method: 'POST', body: '{}' })

r = await api(`/api/folders/${photosId}`)
const nestedRow = r.body?.folders?.find(f => f.id === nestedId)
check('subfolder reports its own size', nestedRow?.size_bytes === png.length,
  `${nestedRow?.size_bytes} vs ${png.length}`)
check('subfolder reports its file count', nestedRow?.file_count === 1, `${nestedRow?.file_count}`)

// Add one file directly in Photos, so its total must be direct + descendant
// rather than either one alone.
const direct = await api(`/api/folders/${photosId}/uploads`, {
  method: 'POST',
  body: JSON.stringify({ name: 'direct.png', sizeBytes: png.length, mimeType: 'image/png' }),
})
trackFile(direct.body.fileId)
await fetch(direct.body.uploadUrl, { method: 'PUT', body: png, headers: direct.body.headers })
await api(`/api/files/${direct.body.fileId}/complete`, { method: 'POST', body: '{}' })

r = await api(`/api/folders/${rootId}`)
const photosRow = r.body?.folders?.find(f => f.id === photosId)
// Photos now holds direct.png plus Nested/deep.png. It also still holds
// ghost.png (status 'failed') and the soft-deleted renamed.png — neither of
// which has bytes in R2, so neither may be counted.
check('folder size sums direct files and descendants',
  photosRow?.size_bytes === png.length * 2,
  `${photosRow?.size_bytes} vs expected ${png.length * 2}`)
check('failed and soft-deleted files are excluded from folder size',
  photosRow?.file_count === 2, `counted ${photosRow?.file_count}, expected 2`)

r = await api(`/api/folders/${nestedId}`)
check('folder reports its own total', r.body?.folder?.sizeBytes === png.length,
  `${r.body?.folder?.sizeBytes}`)

// ── SSR page render ─────────────────────────────────────────────────────────
// The API checks above all talk to /api/* directly. They cannot catch a page
// that renders fine client-side but fails during SSR — which is exactly how a
// bare $fetch (no cookie forwarding) slips through.
const page = await fetch(BASE + '/drive', { headers: { cookie } })
const html = await page.text()
check('GET /drive renders server-side for a signed-in user', page.status === 200,
  `HTTP ${page.status}`)
check('SSR page carries no server error', !/Server Error|\b401\b/.test(html),
  (html.match(/\[GET\][^<"]{0,80}/) || [''])[0])
check('naive-ui styles present in SSR head', (html.match(/cssr-id=/g) || []).length > 0,
  `${(html.match(/cssr-id=/g) || []).length} style tags`)
check('folder contents rendered server-side', /Photos/.test(html))

const nested = await fetch(`${BASE}/drive/${photosId}`, { headers: { cookie } })
const nestedHtml = await nested.text()
check('nested folder page renders', nested.status === 200 && !/Server Error/.test(nestedHtml),
  `HTTP ${nested.status}`)

// ── list view + sorting ─────────────────────────────────────────────────────
// Seed a few names that expose naive string sorting: "b 10" must come after
// "b 9", not before it.
for (const n of ['b 9.txt', 'b 10.txt', 'A first.txt']) {
  const t = await api(`/api/folders/${photosId}/uploads`, {
    method: 'POST',
    body: JSON.stringify({ name: n, sizeBytes: png.length, mimeType: 'image/png' }),
  })
  trackFile(t.body?.fileId)
  if (t.body?.uploadUrl) {
    await fetch(t.body.uploadUrl, { method: 'PUT', body: png, headers: t.body.headers })
    await api(`/api/files/${t.body.fileId}/complete`, { method: 'POST', body: '{}' })
  }
}

const gridPage = await fetch(`${BASE}/drive/${photosId}`, {
  headers: { cookie: `${cookie}; drive-view=grid` },
})
const gridHtml = await gridPage.text()
// Match on rendered class ATTRIBUTES, not bare substrings: Vue inlines the
// scoped <style> block into the SSR HTML, so a plain /list-head/ test matches
// the stylesheet in both views and silently passes.
const hasCards = h => /class="[^"]*\bcard\b[^"]*"/.test(h)
const hasListHead = h => /class="[^"]*\blist-head\b[^"]*"/.test(h)

check('grid view renders cards and no list header',
  hasCards(gridHtml) && !hasListHead(gridHtml),
  `cards=${hasCards(gridHtml)} listHead=${hasListHead(gridHtml)}`)

const listPage = await fetch(`${BASE}/drive/${photosId}`, {
  headers: { cookie: `${cookie}; drive-view=list` },
})
const listHtml = await listPage.text()
check('list view renders a list header and no cards',
  hasListHead(listHtml) && !hasCards(listHtml),
  `cards=${hasCards(listHtml)} listHead=${hasListHead(listHtml)}`)
for (const col of ['Name', 'Type', 'Size', 'Created', 'Modified']) {
  // The header cells are <button>s now, so the label is surrounded by
  // whitespace and an arrow span rather than sitting flush against the tags.
  check(`list header has a sortable ${col} column`,
    new RegExp(`<button[^>]*col-btn[^>]*>\\s*${col}\\b`).test(listHtml))
}
check('active sort column is marked for assistive tech',
  /aria-sort="(ascending|descending)"/.test(listHtml),
  (listHtml.match(/aria-sort="[a-z]+"/) || ['none'])[0])
check('list shows a human file type, not a raw mime',
  /PNG image/.test(listHtml), (listHtml.match(/PNG [a-z]+/) || ['not found'])[0])

// natural sort: the order the names appear in the HTML is the rendered order
const order = [...listHtml.matchAll(/(A first\.txt|b 9\.txt|b 10\.txt)/g)].map(m => m[1])
const firstSeen = order.filter((v, i) => order.indexOf(v) === i)
check('names sort naturally (b 9 before b 10)',
  firstSeen.indexOf('b 9.txt') < firstSeen.indexOf('b 10.txt'), firstSeen.join(' < '))
check('sort is case-insensitive (A first before b 9)',
  firstSeen.indexOf('A first.txt') < firstSeen.indexOf('b 9.txt'), firstSeen.join(' < '))

const descPage = await fetch(`${BASE}/drive/${photosId}`, {
  headers: { cookie: `${cookie}; drive-view=list; drive-dir=desc` },
})
const descHtml = await descPage.text()
const dOrder = [...descHtml.matchAll(/(A first\.txt|b 9\.txt|b 10\.txt)/g)].map(m => m[1])
const dFirst = dOrder.filter((v, i) => dOrder.indexOf(v) === i)
check('descending reverses the order', dFirst.indexOf('b 10.txt') < dFirst.indexOf('A first.txt'),
  dFirst.join(' < '))

// ── batch delete ────────────────────────────────────────────────────────────
const bulkFolder = (await api('/api/folders', {
  method: 'POST',
  body: JSON.stringify({ parentId: rootId, name: 'Bulk' }),
})).body

const bulkChild = (await api('/api/folders', {
  method: 'POST',
  body: JSON.stringify({ parentId: bulkFolder.id, name: 'Child' }),
})).body

const bulkFileIds = []
for (const n of ['one.png', 'two.png']) {
  const t = await api(`/api/folders/${bulkFolder.id}/uploads`, {
    method: 'POST',
    body: JSON.stringify({ name: n, sizeBytes: png.length, mimeType: 'image/png' }),
  })
  trackFile(t.body.fileId)
  await fetch(t.body.uploadUrl, { method: 'PUT', body: png, headers: t.body.headers })
  await api(`/api/files/${t.body.fileId}/complete`, { method: 'POST', body: '{}' })
  bulkFileIds.push(t.body.fileId)
}

r = await api('/api/items/delete', { method: 'POST', body: JSON.stringify({}) })
check('batch delete rejects an empty request', r.status === 400, `HTTP ${r.status}`)

// Deleting the root must be refused even when batched with valid ids.
r = await api('/api/items/delete', {
  method: 'POST',
  body: JSON.stringify({ folderIds: [rootId, bulkChild.id], fileIds: [bulkFileIds[0]] }),
})
check('batch delete refuses the root folder but proceeds with the rest',
  r.status === 200 && r.body?.deletedFolders === 1 && r.body?.deletedFiles === 1
  && r.body?.skipped?.length === 1,
  `folders=${r.body?.deletedFolders} files=${r.body?.deletedFiles} skipped=${JSON.stringify(r.body?.skipped)}`)

r = await api(`/api/folders/${rootId}`)
check('root survived the batch that tried to delete it',
  r.status === 200 && r.body?.folder?.id === rootId, `HTTP ${r.status}`)

r = await api(`/api/folders/${bulkFolder.id}`)
check('batch removed the selected file and subfolder',
  r.body?.files?.length === 1 && r.body?.folders?.length === 0,
  `${r.body?.files?.length} file(s), ${r.body?.folders?.length} folder(s)`)

// Deleting a folder must take its contents with it.
const cascadeParent = (await api('/api/folders', {
  method: 'POST',
  body: JSON.stringify({ parentId: rootId, name: 'Cascade' }),
})).body
const cascadeChild = (await api('/api/folders', {
  method: 'POST',
  body: JSON.stringify({ parentId: cascadeParent.id, name: 'Inner' }),
})).body
const ct = await api(`/api/folders/${cascadeChild.id}/uploads`, {
  method: 'POST',
  body: JSON.stringify({ name: 'buried.png', sizeBytes: png.length, mimeType: 'image/png' }),
})
trackFile(ct.body.fileId)
await fetch(ct.body.uploadUrl, { method: 'PUT', body: png, headers: ct.body.headers })
await api(`/api/files/${ct.body.fileId}/complete`, { method: 'POST', body: '{}' })

r = await api('/api/items/delete', {
  method: 'POST',
  body: JSON.stringify({ folderIds: [cascadeParent.id] }),
})
check('deleting a folder takes its whole subtree', r.body?.deletedDescendants === 1,
  `descendants=${r.body?.deletedDescendants}`)

r = await api(`/api/folders/${cascadeChild.id}`)
check('a descendant of a deleted folder is gone', r.status === 404, `HTTP ${r.status}`)

// ── cleanup ─────────────────────────────────────────────────────────────────
// Deleting the auth user cascades to their profile, folders and file rows.
// R2 objects are NOT cascaded — soft delete deliberately leaves them for the
// retention window — so remove the ones this run created directly.
await admin.auth.admin.deleteUser(created.user.id)

const s3 = new S3Client({ region: 'auto',
  endpoint: `https://${env.NUXT_R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId: env.NUXT_R2_ACCESS_KEY_ID,
    secretAccessKey: env.NUXT_R2_SECRET_ACCESS_KEY } })

// Delete by exact key, one at a time, and only keys this run created.
// No listing, no prefix matching, no bulk delete — a mistake in any of those
// destroys other people's data rather than failing loudly.
let removed = 0
for (const Key of createdKeys) {
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: env.NUXT_R2_BUCKET, Key }))
    removed++
  }
  catch (err) {
    if (err?.$metadata?.httpStatusCode !== 404) {
      console.warn(`  could not remove ${Key}: ${err.message}`)
    }
  }
}
console.log(`  \x1b[2mremoved ${removed} object(s) this run created\x1b[0m`)

console.log(`\n  ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
