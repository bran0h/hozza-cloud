import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The context menu is built in one place and handled in another, and nothing
 * ties them together: a `case 'details':` with no option that emits
 * `key: 'details'` is dead code, and an option whose key no handler matches is
 * a menu entry that does nothing when clicked.
 *
 * Exactly that shipped — the Details handler and modal were wired up, but the
 * line that put "Details…" in the menu was lost to a stale edit anchor, so the
 * feature was invisible while looking complete in the source.
 *
 * A source-level check rather than a mounted one: menuOptions depends on
 * fetched data, permissions and selection state, so covering every branch by
 * mounting costs far more than reading the two lists.
 */
const SOURCE = resolve(__dirname, '../../app/pages/drive/[[id]].vue')
const src = readFileSync(SOURCE, 'utf8')

function section(startMarker: string, endMarker: string): string {
  const start = src.indexOf(startMarker)
  const end = src.indexOf(endMarker, start)
  expect(start, `missing ${startMarker}`).toBeGreaterThan(-1)
  expect(end, `missing ${endMarker}`).toBeGreaterThan(start)
  return src.slice(start, end)
}

const optionsBlock = section('const menuOptions', 'function onMenuSelect')
const handlerBlock = section('function onMenuSelect', '// ── bulk actions')

// Dividers are structural, never actions.
const DIVIDER_KEYS = /^d[\w-]*$/

/*
 * `sort:<key>` and `color:<key>` entries are produced from template literals and
 * dispatched by the handler's default branch, so both sides collapse to a single
 * wildcard key. Comparing the individual values would mean listing every palette
 * entry here and updating this file whenever the palette changes.
 */
const WILDCARD_PREFIXES = ['sort:', 'color:', 'columns:']

const normalise = (k: string) => {
  const prefix = WILDCARD_PREFIXES.find((p) => k.startsWith(p))
  return prefix ? `${prefix}*` : k
}

const offered = new Set([
  ...[...optionsBlock.matchAll(/key:\s*'([a-z:-]+)'/g)].map((m) => normalise(m[1]!)),
  ...(/key:\s*`sort:\$\{/.test(optionsBlock) ? ['sort:*'] : []),
  ...(/key:\s*`color:\$\{/.test(optionsBlock) ? ['color:*'] : []),
  ...(/key:\s*`columns:\$\{/.test(optionsBlock) ? ['columns:*'] : []),
])
const handled = new Set([
  ...[...handlerBlock.matchAll(/case\s*'([a-z:-]+)':/g)].map((m) => normalise(m[1]!)),
  ...(/key\.startsWith\('sort:'\)/.test(handlerBlock) ? ['sort:*'] : []),
  ...(/key\.startsWith\('color:'\)/.test(handlerBlock) ? ['color:*'] : []),
  ...(/key\.startsWith\('columns:'\)/.test(handlerBlock) ? ['columns:*'] : []),
])

// Keys that intentionally do nothing: separators, disabled placeholders, and
// the submenu parents (`sort`, `colour`), which open children rather than act.
const INERT = new Set(['noop', 'sort', 'color', 'columns'])

describe('trash menu', () => {
  const trash = readFileSync(resolve(__dirname, '../../app/pages/trash.vue'), 'utf8')
  const tpl = trash.slice(trash.indexOf('<template>'))
  const script = trash.slice(0, trash.indexOf('<template>'))

  it('suppresses the browser menu, as the drive does', () => {
    // Without this the native menu appeared — Share, Save As, Inspect — which
    // is nonsense for something that has been deleted.
    expect(tpl).toMatch(/@contextmenu\.prevent/)
  })

  it('offers only actions that make sense for deleted items', () => {
    const options = script.slice(
      script.indexOf('const menuOptions'),
      script.indexOf('function onMenuSelect'),
    )
    const keys = [...options.matchAll(/key: '([\w-]+)'/g)].map((m) => m[1])
    expect(keys.sort()).toEqual(['d0', 'empty', 'noop', 'purge', 'restore'])
  })

  it('offers nothing that acts on a live file', () => {
    const options = script.slice(
      script.indexOf('const menuOptions'),
      script.indexOf('function onMenuSelect'),
    )
    for (const forbidden of ['share', 'rename', 'download', 'upload', 'new-folder', 'details']) {
      expect(options, `trash must not offer "${forbidden}"`).not.toContain(`key: '${forbidden}'`)
    }
  })

  it('handles every key it offers', () => {
    const handler = script.slice(script.indexOf('function onMenuSelect'))
    for (const key of ['restore', 'purge', 'empty']) {
      expect(handler).toContain(`'${key}'`)
    }
  })
})

describe('list table layout', () => {
  /*
   * The header moved into a component of its own so the drive and the public
   * share view render one definition rather than two copies — which is exactly
   * how a header ends up sitting over the wrong columns.
   */
  const headerSrc = readFileSync(
    resolve(__dirname, '../../app/components/browser/ListHeader.vue'),
    'utf8',
  )
  const style = headerSrc.slice(headerSrc.indexOf('<style'))

  /** Every `grid-template-columns` declared for the header, base and media. */
  function headerTrackCounts(): number[] {
    const out: number[] = []
    const re = /\.list-head\s*\{[^}]*?grid-template-columns:\s*([^;]+);/gs
    for (const m of style.matchAll(re)) {
      // minmax(a, b) is one track but contains a comma, so collapse it first.
      out.push(
        m[1]!
          .replace(/minmax\([^)]*\)/g, 'T')
          .trim()
          .split(/\s+/).length,
      )
    }
    return out
  }

  const columnCount = (headerSrc.match(/\{ key: '[a-z]+', cls: 'col-/g) || []).length

  it('reads the column definition', () => {
    expect(columnCount).toBeGreaterThan(4)
  })

  it('never declares fewer grid tracks than there are header cells', () => {
    /*
     * A CSS grid does not clip the overflow — it pushes the extra items onto
     * implicit rows. Six header buttons in a three-track grid rendered as
     * "TYPE  UPLOADED BY" with "SIZE" wrapped underneath, which is what a
     * leftover responsive rule was doing on narrow screens.
     *
     * +1 track for the trailing overflow-button column, which has no header.
     */
    for (const count of headerTrackCounts()) {
      expect(
        count,
        `header declares ${count} tracks for ${columnCount} cells`,
      ).toBeGreaterThanOrEqual(columnCount + 1)
    }
  })

  it('keeps the header and the rows on identical tracks', () => {
    const rowStyle = readFileSync(
      resolve(__dirname, '../../app/components/browser/ItemRow.vue'),
      'utf8',
    )
    const rowTracks = /\.browser-row\s*\{[^}]*?grid-template-columns:\s*([^;]+);/s.exec(
      rowStyle,
    )?.[1]
    const headTracks = /\.list-head\s*\{[^}]*?grid-template-columns:\s*([^;]+);/s.exec(style)?.[1]
    // Different track sets means the header labels sit over the wrong columns.
    expect(headTracks?.trim()).toBe(rowTracks?.trim())
  })
})

describe('toolbar', () => {
  const template = src.slice(src.indexOf('<template>'))

  it('offers folder upload from the Upload button, not only the menu', () => {
    // The dropdown renders lazily, so this is invisible to an SSR assertion.
    // It was missing for a while: an edit anchor went stale and folder upload
    // was reachable only by right-clicking empty space.
    expect(/pickFolder\(\)/.test(template)).toBe(true)
    expect(/pickFiles\(\)/.test(template)).toBe(true)
  })

  it('does not repeat toolbar buttons inside the toolbar overflow menu', () => {
    // Upload, New folder and the view toggle are buttons an inch away; listing
    // them again in the ⋮ menu is noise.
    const options = src.slice(
      src.indexOf('const menuOptions'),
      src.indexOf('function onMenuSelect'),
    )
    expect(options).toContain('fromToolbar')
    for (const key of ['upload', 'new-folder', 'toggle-view']) {
      const line = options.split('\n').find((l) => l.includes(`key: '${key}'`)) ?? ''
      expect(line, `${key} must be gated on !fromToolbar`).toBeTruthy()
    }
    expect(options).toMatch(/!fromToolbar/)
  })

  it('keeps an accessible name on the icon-only buttons', () => {
    expect(template).toContain('aria-label="Upload"')
    expect(template).toContain('aria-label="New folder"')
    expect(template).toContain('aria-label="Folder actions"')
  })
})

describe('context menu', () => {
  it('reads both lists', () => {
    expect(offered.size).toBeGreaterThan(4)
    expect(handled.size).toBeGreaterThan(4)
  })

  it('offers sorting somewhere, since the toolbar no longer does', () => {
    expect(offered.has('sort:*')).toBe(true)
    expect(handled.has('sort:*')).toBe(true)
  })

  it('offers a Details entry', () => {
    // The specific regression: handler present, menu entry missing.
    expect(offered.has('details')).toBe(true)
    expect(handled.has('details')).toBe(true)
  })

  it('every handled action is actually reachable from the menu', () => {
    const unreachable = [...handled].filter((k) => !offered.has(k))
    expect(unreachable, 'handled but never offered — dead code').toEqual([])
  })

  it('every menu entry does something when clicked', () => {
    const inert = [...offered].filter(
      (k) => !handled.has(k) && !INERT.has(k) && !DIVIDER_KEYS.test(k),
    )
    expect(inert, 'offered but unhandled — clicking does nothing').toEqual([])
  })
})

/**
 * The same invariant for the public share view, which had the opposite failure:
 * the cards emitted `contextmenu` and rendered a kebab, but the page listened
 * for neither — so right-click fell through to the browser's own menu and the
 * three dots did nothing at all.
 */
describe('share view context menu', () => {
  const src = readFileSync(resolve(__dirname, '../../app/pages/s/[token]/[[id]].vue'), 'utf8')

  const offeredKeys = new Set([...src.matchAll(/\bkey:\s*'([a-z0-9:*-]+)'/g)].map((m) => m[1]!))
  const handledKeys = new Set([...src.matchAll(/key === '([a-z0-9:*-]+)'/g)].map((m) => m[1]!))

  it('listens for the menu the cards emit', () => {
    // Both card types, or one of them is decorative.
    expect(src).toMatch(/@contextmenu="openMenu\(\$event, 'folder'/)
    expect(src).toMatch(/@contextmenu="openMenu\(\$event, 'file'/)
  })

  it('offers a menu on empty space too', () => {
    expect(src).toContain('openBackgroundMenu')
    expect(src).toMatch(/@contextmenu\.prevent="openBackgroundMenu/)
  })

  it('every share menu entry does something', () => {
    const inert = [...offeredKeys].filter((k) => !handledKeys.has(k) && !['noop', 'd0'].includes(k))
    expect(inert, 'offered but unhandled — clicking does nothing').toEqual([])
  })

  it('renders the dropdown it computes options for', () => {
    expect(src).toContain('<NDropdown')
    expect(src).toContain(':options="menuOptions"')
    expect(src).toContain('@select="onMenuSelect"')
  })
})
