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

let pass = 0
let fail = 0

const check = (label, ok, extra = '') => {
  const mark = ok ? '\x1b[32mok  \x1b[0m' : '\x1b[31mFAIL\x1b[0m'
  console.log(`  ${mark} ${label}${extra ? '  ' + extra : ''}`)
  if (ok) pass++
  else fail++
}

// clean any leftover from a previous run
const {
  data: { users },
} = await admin.auth.admin.listUsers()
for (const u of users) if (u.email === EMAIL) await admin.auth.admin.deleteUser(u.id)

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
trackFile(r.body?.fileId)
check(
  'POST uploads returns a presigned ticket',
  r.status === 200 && !!r.body?.uploadUrl,
  `HTTP ${r.status} ${r.body?.message ?? ''}`,
)
const { fileId, uploadUrl, headers: putHeaders } = r.body ?? {}

if (uploadUrl) {
  const put = await fetch(uploadUrl, { method: 'PUT', body: png, headers: putHeaders })
  check('PUT bytes straight to R2', put.ok, `HTTP ${put.status}`)

  // completing before the object exists must fail — the size/HEAD verification
  const bogus = await api(`/api/folders/${photosId}/uploads`, {
    method: 'POST',
    body: JSON.stringify({ name: 'ghost.png', sizeBytes: 999, mimeType: 'image/png' }),
  })
  trackFile(bogus.body?.fileId)
  const gr = await api(`/api/files/${bogus.body.fileId}/complete`, { method: 'POST', body: '{}' })
  check(
    'complete without an uploaded object is refused',
    gr.status === 409,
    `HTTP ${gr.status} — ${gr.body?.message ?? ''}`,
  )

  r = await api(`/api/files/${fileId}/complete`, {
    method: 'POST',
    body: JSON.stringify({ width: 4, height: 4, hasPreview: false }),
  })
  check(
    'POST complete marks the file ready',
    r.status === 200 && r.body?.status === 'ready',
    `HTTP ${r.status} status=${r.body?.status}`,
  )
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
if (loc) {
  const dl = await fetch(loc)
  const bytes = Buffer.from(await dl.arrayBuffer())
  check(
    'downloaded bytes match what was uploaded',
    bytes.equals(png),
    `${bytes.length}b vs ${png.length}b`,
  )
} else check('downloaded bytes match what was uploaded', false, 'no redirect location')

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
trackFile(deep.body.fileId)
await fetch(deep.body.uploadUrl, { method: 'PUT', body: png, headers: deep.body.headers })
await api(`/api/files/${deep.body.fileId}/complete`, { method: 'POST', body: '{}' })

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
trackFile(direct.body.fileId)
await fetch(direct.body.uploadUrl, { method: 'PUT', body: png, headers: direct.body.headers })
await api(`/api/files/${direct.body.fileId}/complete`, { method: 'POST', body: '{}' })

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

// ── touch reachability ──────────────────────────────────────────────────────
// There is no right-click on a phone, so every action behind the context menu
// needs a real control as well.
const touchHtml = await (
  await fetch(`${BASE}/drive/${photosId}`, { headers: { cookie: `${cookie}; drive-view=list` } })
).text()
check(
  'list rows expose an overflow button',
  (touchHtml.match(/aria-label="More actions"/g) || []).length > 0,
  `${(touchHtml.match(/aria-label="More actions"/g) || []).length} button(s)`,
)
check(
  'the toolbar exposes the folder-level menu too',
  /aria-label="Folder actions"/.test(touchHtml),
  'folder actions button present',
)

const gridTouch = await (
  await fetch(`${BASE}/drive/${photosId}`, { headers: { cookie: `${cookie}; drive-view=grid` } })
).text()
check(
  'grid cards expose an overflow button',
  (gridTouch.match(/aria-label="More actions"/g) || []).length > 0,
  `${(gridTouch.match(/aria-label="More actions"/g) || []).length} button(s)`,
)

// The list keeps every column and scrolls sideways instead of dropping them —
// hiding "Uploaded by" and the dates on a phone removed the reason to be in
// list view at all.
check(
  'the list table scrolls horizontally rather than hiding columns',
  /list-scroll/.test(touchHtml),
  'scroll container present',
)
for (const col of ['Uploaded by', 'Created', 'Modified']) {
  check(
    `the ${col} column survives on a narrow screen`,
    new RegExp(`<button[^>]*col-btn[^>]*>\\s*${col}\\b`).test(touchHtml),
    'column still rendered',
  )
}

check(
  'toolbar buttons are icon-only, with no visible text label',
  !/<span class="btn-label"/.test(touchHtml),
  'no text labels',
)
check(
  'toolbar buttons keep an accessible name despite being icon-only',
  /aria-label="Upload"/.test(touchHtml) && /aria-label="New folder"/.test(touchHtml),
  'both labelled',
)

// ── navigation feedback ─────────────────────────────────────────────────────
// Pages await their data in setup, so Suspense holds the current page on screen
// until the next one resolves. Without a progress bar that reads as a freeze.
const driveHtml2 = await (await fetch(`${BASE}/drive`, { headers: { cookie } })).text()
check(
  'the navigation progress bar is mounted',
  /n-loading-bar-container/.test(driveHtml2),
  'loading bar present',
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
check('folder contents rendered server-side', /Photos/.test(html))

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
check(
  'page uses the responsive content padding hook',
  /content-inner/.test(html),
  'content-inner class present',
)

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
const hasCards = (h) => /class="[^"]*\bcard\b[^"]*"/.test(h)
const hasListHead = (h) => /class="[^"]*\blist-head\b[^"]*"/.test(h)

check(
  'grid view renders cards and no list header',
  hasCards(gridHtml) && !hasListHead(gridHtml),
  `cards=${hasCards(gridHtml)} listHead=${hasListHead(gridHtml)}`,
)

const listPage = await fetch(`${BASE}/drive/${photosId}`, {
  headers: { cookie: `${cookie}; drive-view=list` },
})
const listHtml = await listPage.text()
check(
  'list view renders a list header and no cards',
  hasListHead(listHtml) && !hasCards(listHtml),
  `cards=${hasCards(listHtml)} listHead=${hasListHead(listHtml)}`,
)
for (const col of ['Name', 'Type', 'Size', 'Created', 'Modified']) {
  // The header cells are <button>s now, so the label is surrounded by
  // whitespace and an arrow span rather than sitting flush against the tags.
  check(
    `list header has a sortable ${col} column`,
    new RegExp(`<button[^>]*col-btn[^>]*>\\s*${col}\\b`).test(listHtml),
  )
}
check(
  'active sort column is marked for assistive tech',
  /aria-sort="(ascending|descending)"/.test(listHtml),
  (listHtml.match(/aria-sort="[a-z]+"/) || ['none'])[0],
)
check(
  'list shows a human file type, not a raw mime',
  /PNG image/.test(listHtml),
  (listHtml.match(/PNG [a-z]+/) || ['not found'])[0],
)

// natural sort: the order the names appear in the HTML is the rendered order
const order = [...listHtml.matchAll(/(A first\.txt|b 9\.txt|b 10\.txt)/g)].map((m) => m[1])
const firstSeen = order.filter((v, i) => order.indexOf(v) === i)
check(
  'names sort naturally (b 9 before b 10)',
  firstSeen.indexOf('b 9.txt') < firstSeen.indexOf('b 10.txt'),
  firstSeen.join(' < '),
)
check(
  'sort is case-insensitive (A first before b 9)',
  firstSeen.indexOf('A first.txt') < firstSeen.indexOf('b 9.txt'),
  firstSeen.join(' < '),
)

const descPage = await fetch(`${BASE}/drive/${photosId}`, {
  headers: { cookie: `${cookie}; drive-view=list; drive-dir=desc` },
})
const descHtml = await descPage.text()
const dOrder = [...descHtml.matchAll(/(A first\.txt|b 9\.txt|b 10\.txt)/g)].map((m) => m[1])
const dFirst = dOrder.filter((v, i) => dOrder.indexOf(v) === i)
check(
  'descending reverses the order',
  dFirst.indexOf('b 10.txt') < dFirst.indexOf('A first.txt'),
  dFirst.join(' < '),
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
trackFile(ct.body.fileId)
await fetch(ct.body.uploadUrl, { method: 'PUT', body: png, headers: ct.body.headers })
await api(`/api/files/${ct.body.fileId}/complete`, { method: 'POST', body: '{}' })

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
trackFile(st.body.fileId)
await fetch(st.body.uploadUrl, { method: 'PUT', body: png, headers: st.body.headers })
await api(`/api/files/${st.body.fileId}/complete`, { method: 'POST', body: '{}' })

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
check(
  'upload link accepts an anonymous upload',
  a.status === 200 && !!a.body?.uploadUrl,
  `HTTP ${a.status}`,
)
if (a.body?.uploadUrl) {
  trackFile(a.body.fileId)
  const put = await fetch(a.body.uploadUrl, { method: 'PUT', body: png, headers: a.body.headers })
  check('anonymous PUT to R2 succeeds', put.ok, `HTTP ${put.status}`)
  const done = await anon(`/api/share/${uploadToken}/files/${a.body.fileId}/complete`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
  check('anonymous upload completes', done.status === 200, `HTTP ${done.status}`)
}
// An upload link still must not write outside its own subtree.
a = await anon(`/api/share/${uploadToken}/uploads`, {
  method: 'POST',
  body: JSON.stringify({
    folderId: rootId,
    name: 'evil.png',
    sizeBytes: 10,
    mimeType: 'image/png',
  }),
})
check('upload link cannot write outside its subtree', a.status === 404, `HTTP ${a.status}`)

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

// Revocation
r = await api(`/api/folders/${shareFolder.id}/shares`)
const toRevoke = r.body?.find((x) => x.token === readToken)
await api(`/api/shares/${toRevoke.id}`, { method: 'DELETE' })
a = await anon(`/api/share/${readToken}`)
check('revoked link stops working', a.status === 404, `HTTP ${a.status}`)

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
  r.status === 200 && r.body?.[0]?.email === 'friend@example.test',
  JSON.stringify(r.body?.[0]),
)
r = await api(`/api/folders/${shareFolder.id}/shares`)
check(
  'share list hides password hashes',
  r.body?.every((x) => !('password_hash' in x)),
  Object.keys(r.body?.[0] ?? {}).join(','),
)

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
trackFile(tup.body?.fileId)
await fetch(tup.body.uploadUrl, { method: 'PUT', body: png, headers: tup.body.headers })
await api(`/api/files/${tup.body.fileId}/complete`, { method: 'POST', body: '{}' })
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
  for (const u of (await admin.auth.admin.listUsers()).data.users) {
    if (u.email === PLAIN) await admin.auth.admin.deleteUser(u.id)
  }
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
  trackFile(p.body?.fileId)

  await admin.auth.admin.deleteUser(plainUser.user.id)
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
for (const u of (await admin.auth.admin.listUsers()).data.users) {
  if (u.email === FRIEND) await admin.auth.admin.deleteUser(u.id)
}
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

const asFriend = async (path) => {
  const res = await fetch(BASE + path, { headers: { cookie: friendCookie } })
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
check(
  'a recipient with an empty drive still sees Shared with me',
  friendPage.status === 200 && /Shared with me/.test(friendHtml),
  `HTTP ${friendPage.status}`,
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
  'and gets the shares rather than the empty-drive placeholder',
  !/Drop files here to upload/.test(friendHtml),
  /Drop files here to upload/.test(friendHtml) ? 'empty state shown' : 'ok',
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

await admin.auth.admin.deleteUser(friendUser.user.id)

// ── cleanup ─────────────────────────────────────────────────────────────────
// Deleting the auth user cascades to their profile, folders and file rows.
// R2 objects are NOT cascaded — soft delete deliberately leaves them for the
// retention window — so remove the ones this run created directly.
await admin.auth.admin.deleteUser(created.user.id)
await admin.from('admin_emails').delete().eq('email', EMAIL)

const s3 = new S3Client({
  region: 'auto',
  endpoint: `https://${env.NUXT_R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: env.NUXT_R2_ACCESS_KEY_ID,
    secretAccessKey: env.NUXT_R2_SECRET_ACCESS_KEY,
  },
})

// Delete by exact key, one at a time, and only keys this run created.
// No listing, no prefix matching, no bulk delete — a mistake in any of those
// destroys other people's data rather than failing loudly.
let removed = 0
for (const Key of createdKeys) {
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: env.NUXT_R2_BUCKET, Key }))
    removed++
  } catch (err) {
    if (err?.$metadata?.httpStatusCode !== 404) {
      console.warn(`  could not remove ${Key}: ${err.message}`)
    }
  }
}
console.log(`  \x1b[2mremoved ${removed} object(s) this run created\x1b[0m`)

console.log(`\n  ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
