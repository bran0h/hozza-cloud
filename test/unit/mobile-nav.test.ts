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
const layout = readFileSync(resolve(__dirname, '../../app/layouts/default.vue'), 'utf8')

/** Tooltip text is the header's label for each icon-only action. */
const headerActions = [...layout.matchAll(/aria-label="([^"]+)"/g)]
  .map((m) => m[1]!)
  .filter((label) => !['Menu', 'Go to your drive'].includes(label))

describe('mobile navigation', () => {
  it('found the header actions', () => {
    expect(headerActions.length).toBeGreaterThan(2)
  })

  it('opens a drawer from a hamburger below the breakpoint', () => {
    expect(layout).toContain('<NDrawer')
    expect(layout).toMatch(/aria-label="Menu"/)
    // The hamburger only on small screens, the icon row only on large — and
    // both toggles on plain wrappers, since `hidden` on a naive-ui root loses
    // to its own unlayered `display` rule and hides nothing.
    expect(layout).toMatch(/<div class="hidden max-\[720px\]:block">/)
    expect(layout).toMatch(/<div class="min-w-0 max-\[720px\]:hidden">/)
  })

  it('offers every header action in the drawer as well', () => {
    const menu = layout.slice(layout.indexOf('const menuItems'))
    const missing = headerActions.filter((label) => !menu.includes(`'${label}'`))
    expect(missing, 'in the header but unreachable on a phone').toEqual([])
  })

  it('aligns the drawer items with plain buttons', () => {
    // justify-start / justify-end on an NButton loses to its own
    // `justify-content: center`, so every item sat centred.
    expect(layout).toContain('drawer-item')
    expect(layout).toMatch(/\.drawer-item\s*\{[^}]*text-align:\s*right/s)
  })

  it('never lets a long email reach the close button', () => {
    /*
     * An email address has no spaces, so it cannot wrap or shrink below its own
     * length. In the drawer's header row it competed with the close button and
     * pushed it off screen — so the header is a short fixed word and the
     * address lives in the body, with the full width to truncate into.
     */
    expect(layout).toMatch(/<template #header> Menu <\/template>/)
    const body = layout.slice(layout.indexOf('<template #header>'))
    expect(body).toMatch(/whitespace-nowrap[\s\S]{0,80}:title="user\.email"/)
    expect(body).toMatch(/text-ellipsis/)
  })

  it('closes the drawer when an action runs', () => {
    // Otherwise the drawer stays open over the page it just navigated to.
    expect(layout).toContain('fromMenu')
    expect(layout).toMatch(/menuOpen\.value = false/)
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
