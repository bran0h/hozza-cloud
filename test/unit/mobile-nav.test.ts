import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Five icon buttons and an email address do not fit a phone header, so below
 * 720px they move into a drawer.
 *
 * The failure mode this guards against is a quiet one: someone adds a sixth
 * action to the header, it looks fine on a laptop, and on a phone it is simply
 * unreachable — no error, no warning, just a feature nobody can find.
 */
const read = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8')

const layout = read('app/layouts/default.vue')
const drawer = read('app/components/AppNavDrawer.vue')
const share = read('app/pages/s/[token]/[[id]].vue')

/**
 * The header's label for each icon-only action.
 *
 * Static labels, plus both halves of a conditional one — the drive button says
 * "My Drive" to an admin and "Shared with me" to everyone else, and each has to
 * be reachable on a phone.
 */
const headerActions = [
  ...[...layout.matchAll(/\saria-label="([^"{}?]+)"/g)].map((m) => m[1]!),
  ...[...layout.matchAll(/:aria-label="[^"]*?'([^']+)' : '([^']+)'/g)].flatMap((m) => [
    m[1]!,
    m[2]!,
  ]),
].filter((label) => !['Menu', 'Go home'].includes(label))

describe('mobile navigation', () => {
  it('found the header actions', () => {
    expect(headerActions.length).toBeGreaterThan(2)
  })

  it('opens a drawer from a hamburger below the breakpoint', () => {
    expect(layout).toContain('<AppMenuButton')
    expect(layout).toContain('<AppNavDrawer')
    // The hamburger only on small screens, the icon row only on large — and
    // both toggles on plain wrappers, since `hidden` on a naive-ui root loses
    // to its own unlayered `display` rule and hides nothing.
    expect(read('app/components/AppMenuButton.vue')).toMatch(
      /<div class="hidden max-\[720px\]:block">/,
    )
    expect(layout).toMatch(/max-\[720px\]:hidden/)
  })

  it('keeps the theme toggle out of the mobile header', () => {
    /*
     * It sat next to the hamburger while also appearing inside the drawer, so a
     * phone showed the same control twice. The hamburger renders for anonymous
     * visitors too — they have no account actions, but they still need
     * somewhere to change the theme.
     */
    for (const [name, src] of [
      ['layout', layout],
      ['share', share],
    ] as const) {
      const toggle = src.indexOf('<ThemeToggle />')
      expect(toggle, `${name} has no theme toggle`).toBeGreaterThan(-1)
      // The nearest wrapper above it must be the desktop-only one.
      const before = src.slice(0, toggle)
      expect(
        before.lastIndexOf('max-[720px]:hidden'),
        `${name} shows it on mobile`,
      ).toBeGreaterThan(before.lastIndexOf('<AppMenuButton'))
    }
  })

  it('uses icons for the share view account actions, like the app header', () => {
    // They were text buttons in a row of icons.
    const actions = share.slice(share.indexOf('<AppHeader'), share.indexOf('</AppHeader>'))
    expect(actions).toMatch(/aria-label="My drive"/)
    expect(actions).toMatch(/aria-label="Sign out"/)
    expect(actions).not.toMatch(/> My drive </)
  })

  it('gives the share view the same drawer, not its own', () => {
    // It had no hamburger at all: on a phone the account actions crowded the
    // header row, and there was nowhere else for them to go.
    expect(share).toContain('<AppMenuButton')
    expect(share).toContain('<AppNavDrawer')
  })

  it('offers every header action in the drawer as well', () => {
    const menu = layout.slice(layout.indexOf('const menuItems'))
    const missing = headerActions.filter((label) => !menu.includes(`'${label}'`))
    expect(missing, 'in the header but unreachable on a phone').toEqual([])
  })

  it('aligns the drawer items with plain buttons', () => {
    // justify-start / justify-end on an NButton loses to its own
    // `justify-content: center`, so every item sat centred.
    expect(drawer).toContain('drawer-item')
    expect(drawer).toMatch(/\.drawer-item\s*\{[^}]*text-align:\s*right/s)
  })

  it('never lets a long email reach the close button', () => {
    /*
     * An email address has no spaces, so it cannot wrap or shrink below its own
     * length. In the drawer's header row it competed with the close button and
     * pushed it off screen — so the header is a short fixed word and the
     * address lives in the body, with the full width to truncate into.
     */
    expect(drawer).toMatch(/<template #header> Menu <\/template>/)
    const body = drawer.slice(drawer.indexOf('<template #header>'))
    expect(body).toMatch(/whitespace-nowrap[\s\S]{0,80}:title="email"/)
    expect(body).toMatch(/text-ellipsis/)
  })

  it('closes the drawer when an action runs', () => {
    // Otherwise the drawer stays open over the page it just navigated to.
    expect(drawer).toMatch(/show\.value = false/)
  })
})

/**
 * On a phone the toolbar wraps onto its own row under the breadcrumb, and the
 * actions belong against the right edge rather than trailing the kebab.
 */
describe('drive toolbar', () => {
  const drive = readFileSync(resolve(__dirname, '../../app/pages/drive/[[id]].vue'), 'utf8')

  it('pushes the actions to the right of the kebab', () => {
    // ml-auto on the group, not per button — the spacing between the actions
    // must not depend on where the row's free space happens to be.
    expect(drive).toMatch(/<div class="ml-auto flex items-center gap-2\.5">/)
  })

  it('uses a plain row, since NSpace cannot be justified with a utility', () => {
    const toolbar = drive.slice(
      drive.indexOf('Folder actions') - 1200,
      drive.indexOf('Folder actions'),
    )
    expect(toolbar).not.toContain('<NSpace')
  })
})
