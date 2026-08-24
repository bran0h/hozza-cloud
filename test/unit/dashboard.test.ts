import { globSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8')

const endpoint = read('server/api/dashboard.get.ts')
const page = read('app/pages/index.vue')
const login = read('app/pages/login.vue')
const layout = read('app/layouts/default.vue')

/**
 * `/` used to redirect straight to `/drive`, which is a page a non-admin does
 * not have — they landed on a virtual "Shared with me" root that looked like an
 * empty drive.
 */
describe('the landing page', () => {
  it('is where signing in leaves you', () => {
    expect(login).toMatch(/n\.startsWith\('\/'\) \? n : '\/'/)
  })

  it('no longer bounces to the drive', () => {
    expect(page).not.toMatch(/navigateTo\('\/drive', \{ replace: true \}\)/)
  })

  it('works for an account with no drive of its own', () => {
    // driveRootId is null for every non-admin, so the drive tile is conditional
    // and the copy changes rather than promising something that is not there.
    expect(page).toMatch(/v-if="data\?\.driveRootId"/)
    expect(endpoint).toMatch(/driveRootId: root\?\.id \?\? null/)
  })

  it('keeps a way into the drive from every page, and the right one', () => {
    /*
     * The logo goes home now, so the drive needs its own control — and it must
     * not offer a drive to someone who has none: a non-admin gets the shared
     * page in its place.
     */
    expect(layout).toMatch(/isAdmin \? '\/drive' : '\/shared'/)
    expect(layout).toMatch(/\{ label: 'My Drive', run: \(\) => navigateTo\('\/drive'\) \}/)
    expect(layout).toMatch(/\{ label: 'Shared with me', run: \(\) => navigateTo\('\/shared'\) \}/)
  })

  it('sends the two dashboard tiles to two different places', () => {
    // Both used to open /drive, which said they were the same thing.
    expect(page).toMatch(/navigateTo\('\/shared'\)/)
    expect(page).toMatch(/v-if="data\?\.driveRootId"[\s\S]{0,160}navigateTo\('\/drive'\)/)
  })

  it('does not leave a non-admin on a drive that is not theirs', () => {
    // /drive answers with a virtual root for them; the redirect sends them on.
    const drive = read('app/pages/drive/[[id]].vue')
    expect(drive).toMatch(/listing\?\.isVirtual\) navigateTo\('\/shared'/)
  })
})

describe('the dashboard request', () => {
  it('is one request, not four', () => {
    // This is the page whose entire job is to be useful immediately.
    expect(page).toMatch(/useFetch\('\/api\/dashboard'/)
    expect(endpoint).toMatch(/await Promise\.all\(/)
  })

  it('lists only your own recent files', () => {
    /*
     * Through RLS this returned whatever anyone else had recently touched in a
     * folder shared with you — their activity feed rather than yours.
     */
    const recent = endpoint.slice(endpoint.indexOf('Your own files only'))
    expect(recent).toMatch(/\.eq\('owner_id', user\.id\)/)
    expect(recent.slice(0, recent.indexOf('limit(12)'))).not.toMatch(/rls\s*\n?\s*\.from/)
  })

  it('still reads what others shared through RLS', () => {
    // That part is somebody else's data, so the policies stay the authority.
    expect(endpoint).toMatch(/listSharedWithMe\(event, user, rls\)/)
  })

  it('looks up the containing folder through RLS too', () => {
    // Someone with a share on a subfolder must not learn the name of the folder
    // above it — the same rule the breadcrumbs follow.
    const parents = endpoint.slice(endpoint.indexOf('const parentIds'))
    expect(parents).toMatch(/rls\.from\('folders'\)/)
    expect(parents).not.toMatch(/adminDb/)
  })

  it('only offers files that can actually be opened', () => {
    expect(endpoint).toMatch(/\.eq\('status', 'ready'\)/)
    expect(endpoint).toMatch(/\.is\('deleted_at', null\)/)
  })

  it('counts the trash it claims to count', () => {
    // Files and folders both, or the number disagrees with the trash page.
    expect(endpoint).toMatch(/trashCount: \(trashedFiles \?\? 0\) \+ \(trashedFolders \?\? 0\)/)
  })
})

/**
 * The dashboard, the drive and the shared list each carried their own container
 * width — 1100, none, and 900 — so the content jumped sideways as you moved
 * between them.
 */
describe('one content width', () => {
  it('is set once, in the layout', () => {
    expect(layout).toMatch(/<div class="mx-auto w-full max-w-\[1200px\]">/)
  })

  it('and not again per page', () => {
    const APP = resolve(__dirname, '../../app/pages')

    const offenders = globSync('**/*.vue', { cwd: APP })
      // The share view carries its own layout, so it needs its own container.
      .filter((rel) => !rel.startsWith('s/'))
      .filter((rel) => /mx-auto\s+max-w-\[/.test(read(`app/pages/${rel}`)))

    expect(offenders, 'a page setting its own width will not line up').toEqual([])
  })

  it('matches the share view, which cannot use the layout', () => {
    const share = read('app/pages/s/[token]/[[id]].vue')
    expect(share).toMatch(/max-w-\[1200px\]/)
  })
})
