import { globSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Tailwind utilities live in `@layer utilities`. naive-ui injects its component
 * CSS at runtime, unlayered — and an unlayered rule beats every layered one no
 * matter how specific. So a utility on a naive-ui component silently loses to
 * whatever that component declares about itself.
 *
 * This shipped: the upload queue carried `fixed right-5 bottom-5 w-[330px]` on
 * an `<NCard>`, which declares `position: relative; width: 100%`. Every one of
 * those utilities was dead, and the queue sat in the page flow at full width.
 * Nothing failed — it just looked wrong, and only on wide screens.
 *
 * The fix is always the same: put layout on a plain wrapper element, where no
 * unlayered rule is competing.
 */
const APP = resolve(__dirname, '../../app')

const files = globSync('**/*.vue', { cwd: APP }).map((rel) => ({
  rel: `app/${rel}`,
  src: readFileSync(resolve(APP, rel), 'utf8'),
}))

/** Opening tags of naive-ui components, with their attributes. */
const NAIVE_TAG = /<(N[A-Za-z]+)\b((?:[^<>])*?)\/?>/gs

function offenders(pattern: RegExp, onlyTags?: string[]) {
  const found: string[] = []
  for (const { rel, src } of files) {
    const template = src.slice(src.indexOf('<template>'))
    for (const m of template.matchAll(NAIVE_TAG)) {
      const [, tag, attrs] = m
      if (onlyTags && !onlyTags.includes(tag!)) continue
      const cls = /\bclass="([^"]*)"/.exec(attrs!)
      if (cls && pattern.test(cls[1]!)) found.push(`${rel} <${tag}> ${cls[1]}`)
    }
  }
  return found
}

/**
 * Two list-layout regressions that cost row alignment on narrow screens, both
 * invisible to typecheck and to any test that does not measure pixels.
 */
describe('list layout', () => {
  it('defines the .cell class it puts on every list cell', () => {
    // It was a class with no rule behind it, so cells wrapped whenever their
    // content did not fit and that row grew taller than its neighbours.
    const row = files.find((f) => f.rel.endsWith('browser/ItemRow.vue'))!.src
    expect(row).toMatch(/\.cell\s*\{[^}]*white-space:\s*nowrap/)
  })

  it('gives every NDataTable a scroll-x', () => {
    // Without it the table is 100% wide and naive-ui squeezes every column to
    // fit, ignoring the declared widths exactly when they matter most.
    const missing = files
      .filter(({ src }) => src.includes('<NDataTable'))
      .filter(({ src }) => !/:scroll-x=/.test(src))
      .map(({ rel }) => rel)
    expect(missing, 'NDataTable without :scroll-x collapses on mobile').toEqual([])
  })
})

describe('naive-ui props under v-for', () => {
  it('never labels a repeated NTabPane with the tab prop', () => {
    /*
     * NTabs builds its nav from each pane's vnode props, and `:tab` does not
     * survive a v-for — the tabs render with empty labels. Verified against
     * naive-ui 2.45: the #tab slot works, the prop does not. Static panes are
     * fine, which is why this only checks repeated ones.
     */
    const offenders: string[] = []
    for (const { rel, src } of files) {
      for (const m of src.matchAll(/<NTabPane\b[^>]*>/g)) {
        const tag = m[0]!
        if (/v-for=/.test(tag) && /[:\s]tab=/.test(tag)) offenders.push(`${rel} ${tag.trim()}`)
      }
    }
    expect(offenders, 'a repeated NTabPane must label itself with the #tab slot').toEqual([])
  })
})

describe('tailwind against naive-ui', () => {
  it('reads the component templates', () => {
    expect(files.length).toBeGreaterThan(10)
  })

  it('never positions a naive-ui component with utilities', () => {
    // naive-ui sets `position: relative` on many component roots, which wins.
    expect(offenders(/(?:^|[\s:])(fixed|absolute|sticky)(?:\s|$)/)).toEqual([])
  })

  /*
   * Verified against naive-ui 2.45: these declare `display` themselves —
   * NSpace as an inline style, which beats even unlayered CSS. Components that
   * declare nothing (NText, NTooltip) take utilities fine, so flagging them
   * would only force pointless wrappers.
   */
  const DECLARES_DISPLAY = ['NButton', 'NSpace', 'NCard', 'NInputGroup', 'NButtonGroup']

  it('never shows or hides a naive-ui component with a display utility', () => {
    /*
     * The third time this trap bit. `.n-button { display: inline-flex }` and
     * `.n-space { display: flex }` are unlayered, so `hidden` — a layered
     * utility — loses and hides nothing: the mobile hamburger and the full row
     * of desktop icons were on screen at the same time.
     *
     * Responsive variants included: `max-[720px]:hidden` fails the same way.
     */
    expect(
      offenders(/(?:^|[\s:])(hidden|block|inline-flex|flex|grid)(?:\s|$)/, DECLARES_DISPLAY),
    ).toEqual([])
  })

  it("never aligns a naive-ui component's content with a justify utility", () => {
    // `.n-button { justify-content: center }` wins, so drawer items stayed
    // centred however they were asked to align.
    expect(
      offenders(/(?:^|[\s:])justify-(start|end|between|center)(?:\s|$)/, DECLARES_DISPLAY),
    ).toEqual([])
  })

  it('never recolours a naive-ui component with a text-colour utility', () => {
    /*
     * `.n-button { color: var(--n-text-color) }` and friends are unlayered, so
     * `text-white` on the root loses and the control keeps naive-ui's colour.
     * The viewer's Close and Download buttons rendered grey on a dark backdrop
     * for exactly this reason. Font-size utilities (`text-xs`) are unaffected —
     * naive-ui sets font-size via a variable those override cleanly.
     */
    expect(offenders(/(?:^|[\s:])text-(white|black)(?:\s|$)/)).toEqual([])
  })

  it('never sets the width of an NCard with utilities', () => {
    // `.n-card { width: 100% }` — max-w and margins are fine, w- is not.
    expect(offenders(/(?:^|[\s:])w-(full|\[|\d)/, ['NCard'])).toEqual([])
  })
})

/**
 * A bare `Schema.parse()` throws a ZodError, which Nitro does not recognise as
 * an HTTPError — so a bad query string surfaces as `500 Server Error` instead of
 * a 400 the caller can act on. `parseQuery` exists precisely to avoid that, and
 * /api/search shipped without it.
 */
describe('request validation', () => {
  const SERVER = resolve(__dirname, '../../server')
  const server = globSync('api/**/*.ts', { cwd: SERVER }).map((rel) => ({
    rel: `server/${rel}`,
    src: readFileSync(resolve(SERVER, rel), 'utf8'),
  }))

  it('reads the endpoints', () => {
    expect(server.length).toBeGreaterThan(20)
  })

  it('never parses a query string without mapping the error', () => {
    const offenders = server
      .filter(({ src }) => /\.parse\(\s*getQuery\(/.test(src))
      .map(({ rel }) => rel)
    expect(offenders, 'use parseQuery(event, Schema) so a bad query is a 400').toEqual([])
  })

  it('never parses a body without mapping the error', () => {
    const offenders = server
      .filter(({ src }) => /\.parse\(\s*await readBody\(/.test(src))
      .map(({ rel }) => rel)
    expect(offenders, 'use parseBody(event, Schema) so a bad body is a 400').toEqual([])
  })
})
