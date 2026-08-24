import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  GRID_COLUMNS_DEFAULT,
  GRID_COLUMNS_MAX,
  GRID_COLUMNS_MIN,
  GRID_COLUMN_CHOICES,
  clampColumns,
} from '~/composables/useDrivePrefs'

const read = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8')

const drive = read('app/pages/drive/[[id]].vue')
const css = read('app/assets/css/main.css')
const prefs = read('app/composables/useDrivePrefs.ts')

describe('choosing the column count', () => {
  it('offers automatic, then one through twelve', () => {
    // One is a legitimate choice on a wide screen: one big preview per row.
    expect(GRID_COLUMN_CHOICES[0]).toBe('auto')
    expect(GRID_COLUMN_CHOICES.slice(1)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
  })

  it('clamps anything outside that range', () => {
    /*
     * The value lives in a cookie, so it can be a stale option from an older
     * build or something typed by hand — and `repeat(0, …)` or `repeat(-3, …)`
     * is an invalid grid, not a smaller one.
     */
    expect(clampColumns(0)).toBe(GRID_COLUMNS_MIN)
    expect(clampColumns(-4)).toBe(GRID_COLUMNS_MIN)
    expect(clampColumns(99)).toBe(GRID_COLUMNS_MAX)
    expect(clampColumns('auto')).toBe('auto')
    expect(clampColumns('nonsense')).toBe('auto')
    expect(clampColumns(undefined)).toBe('auto')
    // A fractional value would produce a fractional track count.
    expect(clampColumns(3.7)).toBe(4)
  })

  it('remembers the choice the way the other view settings are remembered', () => {
    // A cookie, so the server renders the same grid the client settles on —
    // otherwise every cold load flashes the default layout.
    expect(prefs).toMatch(/useCookie<GridColumns>\('drive-columns'/)
  })

  it('starts at eight columns, not automatic', () => {
    /*
     * `auto` fills the width with as many cards as fit, which on a wide screen
     * is a great many small ones. Eight is a deliberate density.
     */
    expect(GRID_COLUMNS_DEFAULT).toBe(8)
    expect(prefs).toMatch(/'drive-columns',[\s\S]{0,90}default: \(\) => GRID_COLUMNS_DEFAULT/)
  })

  it('still supports automatic when chosen', () => {
    expect(GRID_COLUMN_CHOICES).toContain('auto')
    // The decision lives in the composable now, so every grid shares it.
    expect(prefs).toMatch(/columns\.value === 'auto' \? '' : 'has-columns'/)
  })

  it('passes the number as a variable, not a class per count', () => {
    // A class per count would need `grid-cols-7` and friends to exist; the
    // stylesheet can use the number directly.
    expect(prefs).toMatch(/'--columns': String\(columns\.value\)/)
    expect(css).toMatch(/repeat\(var\(--columns\), minmax\(0, 1fr\)\)/)
  })

  it('zeroes the card floor, or the row silently wraps', () => {
    /*
     * The default track is minmax(--card-min, 1fr). Left in place, a narrow
     * window still applies that floor and the grid wraps to fewer columns than
     * were asked for.
     */
    const block = css.slice(css.indexOf('.browser-grid.has-columns'))
    expect(block.slice(0, block.indexOf('}'))).toMatch(/--card-min: 0/)
  })

  it('does not apply a fixed count on a phone', () => {
    // Six columns on a phone is six unreadable cards.
    const at = css.indexOf('.browser-grid.has-columns')
    expect(css.slice(0, at)).toMatch(/@media \(min-width: 701px\)[\s\S]*$/)
  })

  it('is only offered in grid view', () => {
    expect(drive).toMatch(/view\.value === 'grid'\s*\n?\s*\?\s*\[\s*\{\s*label: `Grid columns/)
  })
})

/**
 * Four grids render cards: folders, files, the skeleton that stands in for them,
 * and the share view. A skeleton on different tracks makes the real content jump
 * into place when it arrives — the one thing a skeleton exists to avoid.
 */
describe('every grid uses the same tracks', () => {
  const gridUsers = [
    'app/pages/drive/[[id]].vue',
    'app/components/browser/BrowserSkeleton.vue',
    'app/pages/s/[token]/[[id]].vue',
  ]

  it('reads the column attributes from one place', () => {
    for (const rel of gridUsers) {
      const src = read(rel)
      expect(src, `${rel} does not take gridClass from the prefs`).toMatch(
        /gridClass[\s\S]{0,80}useDrivePrefs\(\)|useDrivePrefs\(\)[\s\S]{0,120}gridClass/,
      )
    }
  })

  it('and applies them to every browser-grid it renders', () => {
    for (const rel of gridUsers) {
      const src = read(rel)
      // A grid whose class attribute is not followed by the bindings.
      const bare = [...src.matchAll(/class="browser-grid"(?!\s+:class="gridClass")/g)]
      expect(
        bare.map(() => rel),
        `${rel} has a grid that ignores the setting`,
      ).toEqual([])
      expect(src).toMatch(/class="browser-grid" :class="gridClass" :style="gridStyle"/)
    }
  })

  it('does not recompute them per page', () => {
    // Two copies of this logic is how a skeleton ends up on other tracks.
    const drive = read('app/pages/drive/[[id]].vue')
    expect(drive).not.toMatch(/'--columns': String\(columns\.value\)/)
    expect(prefs).toMatch(/'--columns': String\(columns\.value\)/)
  })
})

describe('the drive is no longer the shared list', () => {
  it('does not render a "Shared with me" section', () => {
    /*
     * It had one at the root, which made the drive and /shared two views of the
     * same thing — and for a non-admin the drive was *only* that section.
     *
     * Scoped to the template: the script still names the virtual root, which is
     * the label shown for the instant before it redirects to /shared.
     */
    const template = drive.slice(drive.indexOf('<template>'))
    expect(template).not.toMatch(/Shared with me/)
    expect(template).not.toMatch(/v-for="f in data\.sharedWithMe"/)
  })

  it('and does not count shared folders when deciding it is empty', () => {
    const isEmpty = drive.slice(drive.indexOf('const isEmpty = computed('))
    expect(isEmpty.slice(0, isEmpty.indexOf('\n)'))).not.toMatch(/sharedWithMe/)
  })

  it('while the shared page still lists them', () => {
    expect(read('app/pages/shared.vue')).toMatch(/data\.value\?\.sharedWithMe/)
  })
})
