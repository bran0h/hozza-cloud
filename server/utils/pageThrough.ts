import type { PostgrestError } from '@supabase/supabase-js'

/**
 * Reads every row a query matches, not just the first page of them.
 *
 * PostgREST answers an unbounded `select` with `206 Partial Content` and at most
 * `db-max-rows` rows — 1000 on Supabase's defaults — and the Supabase client
 * reports that as an ordinary success. Nothing anywhere says the answer was cut
 * in half.
 *
 * That silence cost the duplicate finder: it read files oldest-first, so once
 * the library passed 1000 files every later upload fell outside the window and
 * could never match anything. Duplicate detection did not break, it just
 * stopped being able to see the present.
 *
 * The page callback must apply a **total** order — a tiebreaker on `id` if the
 * sort column can repeat — because `range()` pages a result set, and rows that
 * swap places between two calls are rows read twice or not at all.
 */
const PAGE_SIZE = 1000

/** Well past any real library, and short of the memory a handler actually has. */
const HARD_CAP = 100_000

export async function pageThrough<T>(
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: PostgrestError | null }>,
  opts: { pageSize?: number; cap?: number } = {},
): Promise<T[]> {
  const size = opts.pageSize ?? PAGE_SIZE
  const cap = opts.cap ?? HARD_CAP
  const all: T[] = []

  for (let from = 0; from < cap; from += size) {
    const { data, error } = await page(from, Math.min(from + size, cap) - 1)
    if (error) throw mapDbError(error)

    const batch = data ?? []
    all.push(...batch)
    // A short page is the last page. Asking again would cost a round trip to
    // be told the same thing.
    if (batch.length < size) break
  }

  return all
}
