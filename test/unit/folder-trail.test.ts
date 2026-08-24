import { describe, expect, it } from 'vitest'

/**
 * The listing is fetched per folder with its own cache key, so `data` is null
 * for the whole first render after a click. The breadcrumb is built from
 * `data`, so it collapsed to just "My Drive" every time — click three deep and
 * watch the trail vanish and come back.
 *
 * This is what remembers enough of the tree to draw the trail meanwhile.
 */
const listing = (folder: any, breadcrumbs: any[] = [], folders: any[] = []) => ({
  folder,
  breadcrumbs,
  folders,
})

describe('useFolderTrail', () => {
  it('rebuilds the trail for a folder it has seen', () => {
    const { remember, trailFor } = useFolderTrail()

    remember(
      listing(
        { id: 'r1', name: 'My Drive', parentId: null },
        [{ id: 'r1', name: 'My Drive' }],
        [{ id: 'photos', name: 'Photos' }],
      ),
    )

    // Learned as a child of root — enough to draw the trail before its own
    // listing arrives, which is the whole point.
    expect(trailFor('photos')).toEqual([
      { id: 'r1', name: 'My Drive' },
      { id: 'photos', name: 'Photos' },
    ])
  })

  it('extends the trail as you go deeper', () => {
    const { remember, trailFor } = useFolderTrail()
    remember(
      listing(
        { id: 'photos', name: 'Photos', parentId: 'r1' },
        [
          { id: 'r1', name: 'My Drive' },
          { id: 'photos', name: 'Photos' },
        ],
        [{ id: 'trip', name: 'Trip' }],
      ),
    )

    expect(trailFor('trip')?.map((c) => c.name)).toEqual(['My Drive', 'Photos', 'Trip'])
  })

  it('gives up rather than showing half a trail', () => {
    const { trailFor } = useFolderTrail()
    // Half a breadcrumb is more confusing than the root on its own.
    expect(trailFor('never-seen')).toBeNull()
    // 'root' is the route alias for "my own drive", not a folder id — there is
    // nothing to look up, and the crumb is drawn from the label instead.
    expect(trailFor('root')).toBeNull()
    expect(trailFor(null)).toBeNull()
    expect(trailFor(undefined)).toBeNull()
  })

  it('remembers whose drive a folder belongs to', () => {
    const { remember, ownerLabelFor } = useFolderTrail()
    remember(
      listing(
        {
          id: 'theirs',
          name: 'My Drive',
          parentId: null,
          belongsTo: { id: 'u2', email: 'someone@example.com', name: 'Someone' },
        },
        [{ id: 'theirs', name: 'My Drive' }],
        [{ id: 'their-child', name: 'Docs' }],
      ),
    )

    // So the root crumb keeps saying whose drive it is while loading, instead
    // of reading "My Drive" over someone else's files.
    expect(ownerLabelFor('their-child')).toBe('Someone')
  })

  it('does not loop forever on a broken parent chain', () => {
    const { known, trailFor } = useFolderTrail()
    known.value = {
      a: { name: 'A', parentId: 'b' },
      b: { name: 'B', parentId: 'a' },
    }
    expect(() => trailFor('a')).not.toThrow()
    expect(trailFor('a')!.length).toBeLessThanOrEqual(64)
  })
})
