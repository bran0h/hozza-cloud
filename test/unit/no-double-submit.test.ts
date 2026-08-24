import { globSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const APP = resolve(__dirname, '../../app')
const read = (rel: string) => readFileSync(resolve(APP, rel), 'utf8')
const codeOf = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

/**
 * Every write must refuse a second attempt while the first is in flight.
 *
 * "Move to trash" had no such guard: naive-ui awaits the dialog handler and only
 * then closes the dialog, but it leaves the positive button enabled meanwhile —
 * so the dialog sat there for the length of the request and every further click
 * fired another delete. The same hole existed in rename, recolour, move, the
 * share view's remove, and the purge dialog.
 */
const files = globSync('{pages,components}/**/*.vue', { cwd: APP }).map((rel) => ({
  rel,
  src: readFileSync(resolve(APP, rel), 'utf8'),
}))

describe('dialogs that write something', () => {
  /** Every `dialog.<type>({ … onPositiveClick … })` that performs a request. */
  const writingDialogs = files.flatMap(({ rel, src }) => {
    const code = codeOf(src)
    // Up to the closing `})` at two-space indentation, which is where every
    // one of these calls ends.
    return [...code.matchAll(/dialog\.\w+\(\{[\s\S]*?\n {2}\}\)/g)]
      .filter((m) => /\$fetch/.test(m[0]))
      .map((m) => ({ rel, block: m[0] }))
  })

  it('finds the dialogs it is meant to check', () => {
    expect(writingDialogs.length).toBeGreaterThanOrEqual(3)
  })

  it('disables its own button while the request runs', () => {
    /*
     * `loading` on the dialog instance both spins the button and disables it.
     * A page-level `busy` flag is not enough — it reaches the page's own
     * controls, never the dialog's.
     */
    const unguarded = writingDialogs
      .filter(({ block }) => !/loading = true/.test(block))
      .map(({ rel }) => rel)

    expect(unguarded, 'a writing dialog whose button stays clickable').toEqual([])
  })

  it('and releases it whatever happens', () => {
    const leaky = writingDialogs
      .filter(
        ({ block }) =>
          /loading = true/.test(block) && !/finally \{[\s\S]*loading = false/.test(block),
      )
      .map(({ rel }) => rel)

    expect(leaky, 'a dialog that stays loading after a failure').toEqual([])
  })
})

describe('actions reached from a menu', () => {
  /*
   * A context menu item cannot show a spinner, so these need a flag they check
   * on entry — the menu closes and reopens faster than a request completes.
   */
  const guarded = [
    ['pages/drive/[[id]].vue', ['commitRename', 'recolour', 'runMove']],
    ['pages/s/[token]/[[id]].vue', ['runMove']],
    ['pages/trash.vue', ['restore']],
  ] as const

  for (const [rel, fns] of guarded) {
    for (const fn of fns) {
      it(`${rel} › ${fn} refuses a second call`, () => {
        const src = codeOf(read(rel))
        const at = src.indexOf(`function ${fn}(`)
        expect(at, `${fn} not found`).toBeGreaterThan(-1)

        const body = src.slice(at, src.indexOf('\n}', at))
        expect(body, 'no in-flight check on entry').toMatch(
          /if \((?:mutating|busy)\.value\) return/,
        )
        expect(body, 'the flag is never raised').toMatch(/(?:mutating|busy)\.value = true/)
        expect(body, 'the flag is never released').toMatch(
          /finally \{[\s\S]*(?:mutating|busy)\.value = false/,
        )
      })
    }
  }
})
