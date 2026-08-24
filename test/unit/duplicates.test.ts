import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8')
const endpoint = read('server/api/duplicates.get.ts')
const page = read('app/pages/duplicates.vue')

/**
 * Free, now that `checksum` holds the ETag storage computed over the bytes that
 * actually landed: identical content has an identical checksum, so this is a
 * group-by rather than a feature — no hashing, no client work, no new column.
 */
describe('finding duplicates', () => {
  it('groups on checksum and size together', () => {
    /*
     * A multipart ETag is `<hash>-<partCount>`, not a hash of the content, so
     * two different files uploaded in the same number of parts could in
     * principle collide. Size makes that vanishingly unlikely and costs nothing.
     */
    expect(endpoint).toMatch(/\$\{file\.checksum\}:\$\{file\.size_bytes\}/)
  })

  it('ignores files with no checksum at all', () => {
    // Rows written before the ETag was stored would otherwise all group as one.
    expect(endpoint).toMatch(/\.not\('checksum', 'is', null\)/)
  })

  it("only ever looks at the caller's own files", () => {
    /*
     * Someone else's copies of the same photo are their business, and grouping
     * across accounts would tell each of them what the other has.
     */
    expect(endpoint).toMatch(/\.eq\('owner_id', user\.id\)/)
  })

  it('and only files that finished uploading', () => {
    expect(endpoint).toMatch(/\.eq\('status', 'ready'\)/)
    expect(endpoint).toMatch(/\.is\('deleted_at', null\)/)
  })

  it('reports what could be reclaimed, not just the count', () => {
    // Keeping one copy of N frees (N-1) × size, which is the number that decides
    // whether any of this is worth doing.
    expect(endpoint).toMatch(
      /reclaimableBytes: Number\(copies\[0\]!\.size_bytes\) \* \(copies\.length - 1\)/,
    )
    expect(endpoint).toMatch(/\.sort\(\(a, b\) => b\.reclaimableBytes - a\.reclaimableBytes\)/)
  })
})

describe('acting on a group', () => {
  it('keeps the oldest copy', () => {
    /*
     * The oldest is the one other things are most likely to point at, and "keep
     * the original" is what people mean by keeping one.
     */
    const fn = page.slice(page.indexOf('function keepOldest('))
    expect(fn).toMatch(/Date\.parse\(a\.created_at\) - Date\.parse\(b\.created_at\)/)
  })

  it('trashes rather than deletes', () => {
    // A wrong guess about which copy mattered has to be recoverable.
    expect(page).toMatch(/'\/api\/items\/delete'/)
    expect(page).not.toMatch(/purge/)
  })

  it('asks first, and says what it will free', () => {
    expect(page).toMatch(/dialog\.warning\(\{/)
    expect(page).toMatch(/freeing \$\{formatBytes\(group\.reclaimableBytes\)\}/)
  })

  it('disables its own button while working', () => {
    // The same trap as every other writing dialog.
    expect(page).toMatch(/d\.loading = true/)
    expect(page).toMatch(/finally \{[\s\S]*d\.loading = false/)
  })
})
