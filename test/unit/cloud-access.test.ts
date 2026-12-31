import { globSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const read = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8')
const codeOf = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

/*
 * Who may enter is decided by roles managed at auth.hozza.dev; the rule itself
 * ("`cloud`, or `admin` which opens everything") is the database function has_role().
 * These tests pin how this app asks it.
 */

type RpcAnswer = { data: unknown; error: { code?: string; message: string } | null }

let claims: Record<string, unknown> | null
let answers: RpcAnswer[]
let rpcCalls: Array<{ fn: string; args: unknown }>
let profileCreated: boolean | Error

vi.mock('#supabase/server', () => ({
  serverSupabaseUser: async () => claims,
  serverSupabaseClient: async () => ({
    rpc: async (fn: string, args: unknown) => {
      rpcCalls.push({ fn, args })
      return answers.shift() ?? { data: null, error: null }
    },
  }),
  serverSupabaseServiceRole: async () => ({}),
}))

// Nitro auto-imports these in the server; here they are stood in for.
vi.stubGlobal('createError', (e: { statusCode: number; message: string; data?: unknown }) =>
  Object.assign(new Error(e.message), e),
)
vi.stubGlobal('ensureProfile', async () => {
  if (profileCreated instanceof Error) throw profileCreated
  return profileCreated
})

const { hasCloudAccess, requireCloud } = await import('~~/server/utils/auth')

const newEvent = () => ({ context: {} as Record<string, unknown> }) as any
const yes: RpcAnswer = { data: true, error: null }
const no: RpcAnswer = { data: false, error: null }

beforeEach(() => {
  claims = { sub: 'u1', email: 'someone@example.com' }
  answers = []
  rpcCalls = []
  profileCreated = false
})

describe('hasCloudAccess', () => {
  it("asks has_role for the cloud role, with the caller's own session", async () => {
    answers = [yes]
    expect(await hasCloudAccess(newEvent())).toBe(true)
    expect(rpcCalls).toEqual([{ fn: 'has_role', args: { role_name: 'cloud' } }])
  })

  it('says no for an account that holds neither cloud nor admin', async () => {
    answers = [no]
    expect(await hasCloudAccess(newEvent())).toBe(false)
  })

  it('asks once per request, however many routes check', async () => {
    answers = [yes]
    const event = newEvent()
    await hasCloudAccess(event)
    await hasCloudAccess(event)
    await hasCloudAccess(event)
    expect(rpcCalls).toHaveLength(1)
  })

  it('says no without a session and does not ask the database', async () => {
    claims = null
    expect(await hasCloudAccess(newEvent())).toBe(false)
    expect(rpcCalls).toHaveLength(0)
  })

  it('keeps the old rule while the roles migration is not applied (PGRST202)', async () => {
    // Deploying before migrating must not lock anyone out.
    answers = [{ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }]
    expect(await hasCloudAccess(newEvent())).toBe(true)
  })

  it('fails loudly on any other database error rather than guessing', async () => {
    answers = [{ data: null, error: { code: '57014', message: 'statement timeout' } }]
    await expect(hasCloudAccess(newEvent())).rejects.toMatchObject({ statusCode: 500 })
  })

  it('heals a missing profile and asks again: allowlisted emails become admins on creation', async () => {
    profileCreated = true
    answers = [no, yes]
    expect(await hasCloudAccess(newEvent())).toBe(true)
    expect(rpcCalls).toHaveLength(2)
  })

  it('stays out when the healed profile still has no role', async () => {
    profileCreated = true
    answers = [no, no]
    expect(await hasCloudAccess(newEvent())).toBe(false)
  })

  it('treats a failed heal as "no access", not as a crash', async () => {
    profileCreated = new Error('Your account has no email address')
    answers = [no]
    expect(await hasCloudAccess(newEvent())).toBe(false)
  })
})

describe('requireCloud', () => {
  it('returns the user when allowed', async () => {
    answers = [yes]
    expect(await requireCloud(newEvent())).toMatchObject({ id: 'u1', email: 'someone@example.com' })
  })

  it('is 401 when not signed in, before any role question', async () => {
    claims = null
    await expect(requireCloud(newEvent())).rejects.toMatchObject({ statusCode: 401 })
    expect(rpcCalls).toHaveLength(0)
  })

  it('is 403 no_cloud_access when signed in without the role, with a machine-readable reason', async () => {
    answers = [no]
    await expect(requireCloud(newEvent())).rejects.toMatchObject({
      statusCode: 403,
      message: 'no_cloud_access',
      data: { reason: 'no_cloud_access' },
    })
  })
})

describe('where the role is required', () => {
  const routes = globSync('server/api/**/*.ts', { cwd: resolve(__dirname, '../..') })

  it('is on every route of the app itself', () => {
    const open = [
      'server/api/me.get.ts', // has to answer, so the browser can learn it has no access
    ]
    const bare = routes.filter((f) => {
      if (open.includes(f) || f.startsWith('server/api/share/')) return false
      const src = codeOf(read(f))
      return /requireUser\(/.test(src) && !/requireCloud\(|requireAdmin\(/.test(src)
    })
    expect(bare).toEqual([])
  })

  it('is NOT on routes behind a public link: the link is the invitation', () => {
    const behindLinks = routes.filter((f) => f.startsWith('server/api/share/'))
    expect(behindLinks.length).toBeGreaterThan(0)
    for (const f of behindLinks) expect(codeOf(read(f))).not.toMatch(/requireCloud\(/)
  })

  it('lets /api/me answer without it, and reports what the browser needs', () => {
    const me = codeOf(read('server/api/me.get.ts'))
    expect(me).not.toMatch(/requireCloud\(/)
    expect(me).toMatch(/hasCloudAccess\(event\)/)
    expect(me).toMatch(/cloudAccess/)
    expect(me).toMatch(/roles/)
  })
})

describe('the browser side', () => {
  const layout = read('app/layouts/default.vue')
  const page = read('app/pages/no-access.vue')

  it('sends an account without access to an explanation, not a wall of failed requests', () => {
    expect(layout).toMatch(/cloudAccess === false/)
    expect(layout).toMatch(/navigateTo\('\/no-access'/)
  })

  it('has that page outside the default layout, so it cannot redirect to itself', () => {
    expect(page).toMatch(/layout: false/)
  })

  it('does not strand someone whose role was just granted', () => {
    expect(page).toMatch(/cloudAccess/)
    expect(page).toMatch(/navigateTo\('\/', \{ replace: true \}\)/)
  })

  it('keeps public share pages out of the redirect (they use no layout)', () => {
    expect(read('app/pages/s/[token]/[[id]].vue')).toMatch(/layout: false/)
  })
})

describe('sharing with an email', () => {
  const create = codeOf(read('server/api/folders/[id]/shares.post.ts'))
  const grant = codeOf(read('server/utils/grantAccess.ts'))

  it('gives the recipient the cloud role, since they could not open the app without it', () => {
    expect(create).toMatch(/grantCloudToEmails\(event, body\.emails\)/)
    expect(grant).toMatch(/grant_role_to_email/)
    expect(grant).toMatch(/p_role: 'cloud'/)
  })

  it('does so after the share rows exist, and never fails the share because of it', () => {
    expect(create.indexOf('grantCloudToEmails')).toBeGreaterThan(
      create.indexOf("audience: 'email'"),
    )
    expect(grant).toMatch(/console\.error/)
    expect(grant).not.toMatch(/throw /)
  })
})

describe('the admin panel', () => {
  const patch = codeOf(read('server/api/admin/users/[id].patch.ts'))
  const list = codeOf(read('server/api/admin/users/index.get.ts'))
  const page = codeOf(read('app/pages/admin/index.vue'))

  it('no longer edits roles: they are managed at auth.hozza.dev', () => {
    expect(patch).not.toMatch(/\brole\b/)
    expect(patch).toMatch(/quotaBytes/)
    expect(page).not.toMatch(/NSelect/)
    expect(page).toMatch(/config\.public\.authUrl/)
  })

  it('still lists everyone with their roles', () => {
    expect(list).toMatch(/roles/)
  })

  it('makes nobody an admin: that happens at auth.hozza.dev only', () => {
    const provision = codeOf(read('server/utils/provision.ts'))
    const backfill = codeOf(read('database/seeders/04_backfill_users.ts'))
    for (const code of [provision, backfill]) expect(code).not.toMatch(/admin_emails/)
    expect(provision).not.toMatch(/\brole:/)
  })
})
