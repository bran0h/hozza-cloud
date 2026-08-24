import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8')
const codeOf = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

const composable = read('app/composables/useProfile.ts')
const drive = read('app/pages/drive/[[id]].vue')

/**
 * The profile drives the storage meter and whether the admin button exists, so
 * anything that empties it — even briefly — makes both vanish and come back.
 * During a batch of uploads that read as flickering chrome.
 */
describe('refreshing the profile', () => {
  it('never clears the value it is replacing', () => {
    const refresh = codeOf(composable).slice(codeOf(composable).indexOf('async function refresh('))
    const body = refresh.slice(0, refresh.indexOf('\n  }'))
    expect(body, 'clearing it unmounts every consumer for the length of the request').not.toMatch(
      /profile\.value = null/,
    )
    expect(body).toMatch(/profile\.value = fresh/)
  })

  it('keeps the old value when the request fails', () => {
    // A lost refresh is not news about the account.
    const refresh = composable.slice(composable.indexOf('async function refresh('))
    expect(refresh.slice(0, refresh.indexOf('\n  }'))).toMatch(/catch \{\s*return profile\.value/)
  })

  it('is read once per batch, not once per file', () => {
    /*
     * Fifty uploads meant fifty requests for the same number. The meter can only
     * be wrong by the size of what is still in flight, which the queue is
     * already showing.
     */
    const code = codeOf(drive)
    expect(code).toMatch(/watch\(uploadsInFlight, \(now, before\) => \{/)
    expect(code).toMatch(/before > 0 && now === 0/)

    // And not inside the per-upload watcher.
    const spliced = code.slice(code.indexOf("u.state === 'done').length"))
    expect(spliced.slice(0, spliced.indexOf('\n)'))).not.toMatch(/refreshProfile/)
  })
})
