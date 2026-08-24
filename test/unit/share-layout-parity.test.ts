import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The share view and the drive showed the same kind of thing through different
 * markup: a shorter header with different padding and background, and a toolbar
 * of text buttons instead of the icon row. Following a share link looked like
 * arriving at a different product.
 *
 * The fix is shared components rather than matched copies, so these check that
 * the copies are gone.
 */
const read = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8')

const share = read('app/pages/s/[token]/[[id]].vue')
const drive = read('app/pages/drive/[[id]].vue')
const layout = read('app/layouts/default.vue')

describe('share view matches the app', () => {
  it('uses the one header component, not its own markup', () => {
    expect(share).toContain('<AppHeader')
    expect(layout).toContain('<AppHeader')
    // The hand-rolled header is gone from both.
    expect(share).not.toMatch(/<header class=/)
    expect(layout).not.toMatch(/<NLayoutHeader/)
  })

  it('renders the same list table, from the same components', () => {
    for (const [name, src] of [
      ['share', share],
      ['drive', drive],
    ] as const) {
      expect(src, `${name} does not use the shared list header`).toContain('<BrowserListHeader />')
      expect(src, `${name} does not use the shared row`).toContain('<BrowserItemRow')
    }
  })

  it('declares the column tracks in exactly one place', () => {
    // Two copies of a track definition is how a header ends up sitting over the
    // wrong columns.
    for (const [name, src] of [
      ['share', share],
      ['drive', drive],
      ['layout', layout],
    ] as const) {
      expect(src, `${name} still declares list-head tracks`).not.toMatch(/\.list-head\s*\{/)
    }
  })

  it('offers the same view toggle in both toolbars', () => {
    expect(share).toContain('<BrowserViewToggle />')
    expect(drive).toContain('<BrowserViewToggle />')
  })

  it('actually renders a list when the toggle says list', () => {
    // Otherwise the toggle is decoration: it was shared state, so switching on
    // the drive would have left the share view stuck on the grid.
    expect(share).toMatch(/v-else-if="view === 'list'"/)
  })

  it('shapes the share toolbar like the drive one', () => {
    // Kebab on the left, actions against the right edge.
    expect(share).toMatch(/aria-label="Folder actions"/)
    expect(share).toMatch(/<div class="ml-auto flex items-center gap-2\.5">/)
    expect(drive).toMatch(/<div class="ml-auto flex items-center gap-2\.5">/)
  })
})
