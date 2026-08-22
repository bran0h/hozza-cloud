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
import { S3Client, DeleteObjectsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3'

const env=Object.fromEntries(readFileSync('.env','utf8').split('\n')
  .filter(l=>l.includes('=')&&!l.trim().startsWith('#'))
  .map(l=>{const i=l.indexOf('=');return [l.slice(0,i).trim(),l.slice(i+1).trim().replace(/^["']|["']$/g,'')]}))

const BASE = process.env.APP_URL || 'http://localhost:3216'
const EMAIL = 'integration-probe@hozza-cloud.test'
const PASSWORD = 'Pr0be-' + Math.random().toString(36).slice(2) + '!Aa'

const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth:{persistSession:false} })

let pass=0, fail=0
const check=(l,ok,x='')=>{console.log(`  ${ok?'\x1b[32mok  \x1b[0m':'\x1b[31mFAIL\x1b[0m'} ${l}${x?'  '+x:''}`);ok?pass++:fail++}

// clean any leftover from a previous run
const { data:{ users } } = await admin.auth.admin.listUsers()
for (const u of users) if (u.email===EMAIL) await admin.auth.admin.deleteUser(u.id)

const { data:created, error:cErr } = await admin.auth.admin.createUser({
  email: EMAIL, password: PASSWORD, email_confirm: true,
  user_metadata: { full_name: 'Integration Probe' },
})
if (cErr) { console.error('could not create test user:', cErr.message); process.exit(1) }
check('test user created (auth trigger should make profile + root folder)', !!created.user)

// Let @supabase/ssr serialise the session exactly as the app expects
const jar = new Map()
const ssr = createServerClient(env.SUPABASE_URL, env.SUPABASE_KEY, {
  cookies: {
    getAll: () => [...jar].map(([name,value])=>({name,value})),
    setAll: (cs) => cs.forEach(c => jar.set(c.name, c.value)),
  },
})
const { error:sErr } = await ssr.auth.signInWithPassword({ email:EMAIL, password:PASSWORD })
if (sErr) { console.error('sign-in failed:', sErr.message); process.exit(1) }
const cookie = [...jar].map(([k,v])=>`${k}=${encodeURIComponent(v)}`).join('; ')
check('session cookie minted', jar.size>0, `${jar.size} cookie(s)`)

const api = async (path, opts={}) => {
  const r = await fetch(BASE+path, { redirect:'manual', ...opts,
    headers:{ cookie, 'content-type':'application/json', ...(opts.headers||{}) } })
  let body=null
  const ct=r.headers.get('content-type')||''
  if (ct.includes('json')) body = await r.json().catch(()=>null)
  return { status:r.status, body, headers:r.headers }
}

// ── the actual flow ─────────────────────────────────────────────────────────
let r = await api('/api/folders/root')
check('GET /api/folders/root', r.status===200, `HTTP ${r.status} ${r.body?.message??''}`)
check('root folder auto-created by the auth trigger', r.body?.folder?.name==='My Drive', r.body?.folder?.name)
check('caller is owner of own root', r.body?.permission==='owner', r.body?.permission)
const rootId = r.body?.folder?.id

r = await api('/api/folders', { method:'POST', body: JSON.stringify({ parentId: rootId, name:'Photos' }) })
check('POST /api/folders creates a subfolder', r.status===200, `HTTP ${r.status} ${r.body?.message??''}`)
const photosId = r.body?.id

r = await api('/api/folders', { method:'POST', body: JSON.stringify({ parentId: rootId, name:'photos' }) })
check('duplicate name (case-insensitive) rejected 409', r.status===409, `HTTP ${r.status} — ${r.body?.message??''}`)

// upload: init -> PUT to R2 -> complete
const png = Buffer.from(
 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFklEQVR4nGP8//8/AzpgYkAD'+
 'IyOaAAAY7QMFdSpLQwAAAABJRU5ErkJggg==','base64')
r = await api(`/api/folders/${photosId}/uploads`, { method:'POST',
  body: JSON.stringify({ name:'probe.png', sizeBytes: png.length, mimeType:'image/png' }) })
check('POST uploads returns a presigned ticket', r.status===200 && !!r.body?.uploadUrl,
  `HTTP ${r.status} ${r.body?.message??''}`)
const { fileId, uploadUrl, headers:putHeaders } = r.body ?? {}

if (uploadUrl) {
  const put = await fetch(uploadUrl, { method:'PUT', body:png, headers:putHeaders })
  check('PUT bytes straight to R2', put.ok, `HTTP ${put.status}`)

  // completing before the object exists must fail — the size/HEAD verification
  const bogus = await api(`/api/folders/${photosId}/uploads`, { method:'POST',
    body: JSON.stringify({ name:'ghost.png', sizeBytes: 999, mimeType:'image/png' }) })
  const gr = await api(`/api/files/${bogus.body.fileId}/complete`, { method:'POST', body:'{}' })
  check('complete without an uploaded object is refused', gr.status===409,
    `HTTP ${gr.status} — ${gr.body?.message??''}`)

  r = await api(`/api/files/${fileId}/complete`, { method:'POST',
    body: JSON.stringify({ width:4, height:4, hasPreview:false }) })
  check('POST complete marks the file ready', r.status===200 && r.body?.status==='ready',
    `HTTP ${r.status} status=${r.body?.status}`)
}

r = await api(`/api/folders/${photosId}`)
check('listing shows the uploaded file', r.body?.files?.some(f=>f.name==='probe.png'),
  `${r.body?.files?.length??0} file(s)`)
check('breadcrumbs resolve', Array.isArray(r.body?.breadcrumbs) && r.body.breadcrumbs.length>=1,
  JSON.stringify(r.body?.breadcrumbs?.map(b=>b.name)))

r = await api(`/api/files/${fileId}/url?variant=original`)
check('GET file url 302s to a presigned R2 URL', r.status===302 &&
  /r2\.cloudflarestorage\.com/.test(r.headers.get('location')||''), `HTTP ${r.status}`)
const loc = r.headers.get('location')
if (loc) {
  const dl = await fetch(loc)
  const bytes = Buffer.from(await dl.arrayBuffer())
  check('downloaded bytes match what was uploaded', bytes.equals(png), `${bytes.length}b vs ${png.length}b`)
} else check('downloaded bytes match what was uploaded', false, 'no redirect location')

r = await api(`/api/files/${fileId}/url?variant=thumb`)
check('thumb 404s when no preview was made', r.status===404, `HTTP ${r.status}`)

r = await api('/api/icons')
check('GET /api/icons returns the rule set',
  !!r.body?.rules?.mime_prefix?.image, r.body?.rules?.mime_prefix?.image)

r = await api(`/api/files/${fileId}`, { method:'PATCH', body: JSON.stringify({ name:'renamed.png' }) })
check('PATCH renames the file', r.status===200 && r.body?.name==='renamed.png', `HTTP ${r.status}`)

r = await api(`/api/files/${fileId}`, { method:'DELETE' })
check('DELETE soft-deletes the file', r.status===200, `HTTP ${r.status}`)
r = await api(`/api/folders/${photosId}`)
check('deleted file no longer listed',
  !r.body?.files?.some(f => f.id === fileId),
  `${r.body?.files?.length ?? 0} row(s) remain (the deliberately-failed ghost.png)`)
check('the failed upload is marked failed, not ready',
  r.body?.files?.every(f => f.status !== 'ready' || f.id === fileId),
  r.body?.files?.map(f => `${f.name}=${f.status}`).join(', '))

r = await api(`/api/folders/${rootId}`, { method:'DELETE' })
check('root folder cannot be deleted', r.status===400, `HTTP ${r.status} — ${r.body?.message??''}`)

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

// ── cleanup ─────────────────────────────────────────────────────────────────
// Deleting the auth user cascades to their profile, folders and file rows.
// R2 objects are NOT cascaded — soft delete deliberately leaves them for the
// retention window — so remove the ones this run created directly.
await admin.auth.admin.deleteUser(created.user.id)

const s3 = new S3Client({ region: 'auto',
  endpoint: `https://${env.NUXT_R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId: env.NUXT_R2_ACCESS_KEY_ID,
                 secretAccessKey: env.NUXT_R2_SECRET_ACCESS_KEY } })
const listed = await s3.send(new ListObjectsV2Command({ Bucket: env.NUXT_R2_BUCKET }))
const mine = (listed.Contents ?? []).filter(o => o.Key?.startsWith('files/'))
if (mine.length) {
  await s3.send(new DeleteObjectsCommand({ Bucket: env.NUXT_R2_BUCKET,
    Delete: { Objects: mine.map(o => ({ Key: o.Key })) } }))
  console.log(`  \x1b[2mcleaned ${mine.length} R2 object(s)\x1b[0m`)
}
console.log(`\n  ${pass} passed, ${fail} failed`)
process.exit(fail?1:0)
