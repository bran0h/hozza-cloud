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

// `sort:<key>` entries are produced from a template literal and dispatched by
// the handler's default branch, so both sides are normalised to `sort:*`.
const normalise = (k: string) => (k.startsWith('sort:') ? 'sort:*' : k)

const offered = new Set([
  ...[...optionsBlock.matchAll(/key:\s*'([a-z:-]+)'/g)].map((m) => normalise(m[1]!)),
  ...(/key:\s*`sort:\$\{/.test(optionsBlock) ? ['sort:*'] : []),
])
const handled = new Set([
  ...[...handlerBlock.matchAll(/case\s*'([a-z:-]+)':/g)].map((m) => normalise(m[1]!)),
  ...(/key\.startsWith\('sort:'\)/.test(handlerBlock) ? ['sort:*'] : []),
])

// Keys that intentionally do nothing: separators, disabled placeholders, and
// `sort` itself, which is a submenu parent rather than an action.
const INERT = new Set(['noop', 'sort'])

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
