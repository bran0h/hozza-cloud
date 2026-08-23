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

describe('tailwind against naive-ui', () => {
  it('reads the component templates', () => {
    expect(files.length).toBeGreaterThan(10)
  })

  it('never positions a naive-ui component with utilities', () => {
    // naive-ui sets `position: relative` on many component roots, which wins.
    expect(offenders(/(?:^|[\s:])(fixed|absolute|sticky)(?:\s|$)/)).toEqual([])
  })

  it('never sets the width of an NCard with utilities', () => {
    // `.n-card { width: 100% }` — max-w and margins are fine, w- is not.
    expect(offenders(/(?:^|[\s:])w-(full|\[|\d)/, ['NCard'])).toEqual([])
  })
})
