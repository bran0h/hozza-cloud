import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { pageThrough } from '~~/server/utils/pageThrough'

/**
 * The bug this exists for: PostgREST answers an unbounded `select` with at most
 * `db-max-rows` rows and a `206`, and the Supabase client reports that as a
 * plain success. Duplicate detection read files oldest-first, so once the drive
 * passed a thousand files nothing uploaded afterwards could ever be matched —
 * with no error anywhere to suggest the query had been cut short.
 */
describe('pageThrough', () => {
  const rows = (n: number, offset = 0) => Array.from({ length: n }, (_, i) => ({ i: offset + i }))

  it('keeps asking while pages come back full', async () => {
    const asked: Array<[number, number]> = []
    const all = await pageThrough<{ i: number }>(
      (from, to) => {
        asked.push([from, to])
        const remaining = 2500 - from
        return Promise.resolve({
          data: rows(Math.max(0, Math.min(1000, remaining)), from),
          error: null,
        })
      },
      { pageSize: 1000 },
    )

    expect(all).toHaveLength(2500)
    // Contiguous, non-overlapping windows: a gap loses rows, an overlap
    // double-counts them and invents duplicates that are not there.
    expect(asked).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ])
  })

  it('stops on a short page rather than spending a round trip to be told so', async () => {
    let calls = 0
    const all = await pageThrough<{ i: number }>(
      () => {
        calls++
        return Promise.resolve({ data: rows(40), error: null })
      },
      { pageSize: 100 },
    )
    expect(all).toHaveLength(40)
    expect(calls).toBe(1)
  })

  it('handles an empty result without a second call', async () => {
    let calls = 0
    const all = await pageThrough<{ i: number }>(() => {
      calls++
      return Promise.resolve({ data: [], error: null })
    })
    expect(all).toEqual([])
    expect(calls).toBe(1)
  })

  it('never reads past the cap', async () => {
    const all = await pageThrough<{ i: number }>(
      (from, to) => Promise.resolve({ data: rows(to - from + 1, from), error: null }),
      { pageSize: 100, cap: 250 },
    )
    expect(all).toHaveLength(250)
  })

  it('surfaces an error instead of returning a partial answer', async () => {
    await expect(
      pageThrough<{ i: number }>(
        (from) =>
          from === 0
            ? Promise.resolve({ data: rows(100), error: null })
            : Promise.resolve({
                data: null,
                error: { message: 'boom', details: '', hint: '', code: 'XX000' } as any,
              }),
        { pageSize: 100 },
      ),
    ).rejects.toThrow()
  })
})

/**
 * The call sites matter as much as the helper: a single unpaged select is enough
 * to bring the silent truncation back, and it fails invisibly.
 */
describe('queries that must read every row', () => {
  const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8')

  it.each([
    ['server/api/duplicates.get.ts', 'the duplicate finder groups the whole drive'],
    ['server/api/dashboard.get.ts', 'the dashboard counts duplicate sets'],
    ['server/api/folders/[id]/index.get.ts', 'a folder listing renders every child'],
    ['server/api/folders/[id]/index.delete.ts', 'trashing a folder stamps its whole subtree'],
  ])('%s pages its select', (path) => {
    const source = read(path)
    expect(source).toContain('pageThrough')
    expect(source).toContain('.range(from, to)')
  })

  it('pages with a total order, so rows cannot swap between windows', () => {
    // `created_at` and `name` both repeat — a folder upload writes many rows in
    // the same millisecond — so each needs a tiebreaker to page safely.
    for (const path of ['server/api/duplicates.get.ts', 'server/api/folders/[id]/index.get.ts']) {
      const source = read(path)
      for (const block of source.split('pageThrough').slice(1)) {
        const query = block.slice(0, block.indexOf('.range(from, to)'))
        expect(query, `${path}: paged query without an id tiebreaker`).toContain(".order('id')")
      }
    }
  })
})
