import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * naive-ui's `--n-*` variables exist only *inside* a naive-ui component. The
 * search overlay and the file viewer teleport to <body>, so they get the
 * fallback — and the fallbacks were a flat light palette while the panels
 * followed the theme, which put white text on a white surface.
 *
 * Two separate ways that happened, both fixed here:
 *  - `--color-surface`'s fallback was `#fff` regardless of theme
 *  - `color-scheme: light dark` handed the *text* colour to the OS setting,
 *    while everything else followed the `color-mode` cookie
 */
const raw = readFileSync(resolve(__dirname, '../../app/assets/css/main.css'), 'utf8')

// The comments here quote the very patterns being checked for, since they
// explain the bugs. Scan the rules, not the prose.
const css = raw.replace(/\/\*[\s\S]*?\*\//g, '')

describe('theme tokens', () => {
  it('gives every naive-ui variable a fallback', () => {
    // A bare var(--n-*) resolves to nothing outside a naive-ui component.
    const bare = [...css.matchAll(/var\(--n-[a-z-]+\)/g)].map((m) => m[0])
    expect(bare, 'needs a fallback for use outside naive-ui').toEqual([])
  })

  it('themes those fallbacks instead of assuming light', () => {
    for (const token of ['--surface-fallback', '--ink-fallback', '--line-fallback']) {
      expect(css, `${token} has no light value`).toMatch(
        new RegExp(`:root\\s*\\{[^}]*${token}`, 's'),
      )
      expect(css, `${token} has no dark value`).toMatch(
        new RegExp(`:root\\.dark\\s*\\{[^}]*${token}`, 's'),
      )
    }
  })

  it('ties color-scheme to the app theme, not the OS', () => {
    expect(css).not.toContain('color-scheme: light dark')
    expect(css).toMatch(/:root\s*\{[^}]*color-scheme:\s*light/s)
    expect(css).toMatch(/:root\.dark\s*\{[^}]*color-scheme:\s*dark/s)
  })

  it('sets a colour on body, which teleported content inherits', () => {
    expect(css).toMatch(/body\s*\{[^}]*color:\s*var\(--ink-fallback\)/s)
  })
})
