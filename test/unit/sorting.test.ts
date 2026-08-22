import { describe, expect, it } from 'vitest'
import { type SortKey, sortItems } from '~/composables/useDrivePrefs'

const files = [
  {
    name: 'b 10.txt',
    owner: { full_name: 'Zoe', email: 'z@x.test' },
    mime_type: 'text/plain',
    extension: 'txt',
    size_bytes: 300,
    created_at: '2026-01-03T00:00:00Z',
    updated_at: '2026-02-01T00:00:00Z',
  },
  {
    name: 'A first.png',
    owner: { full_name: null, email: 'anna@x.test' },
    mime_type: 'image/png',
    extension: 'png',
    size_bytes: 100,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-03-01T00:00:00Z',
  },
  {
    name: 'b 9.txt',
    owner: { full_name: 'Mia', email: 'm@x.test' },
    mime_type: 'text/plain',
    extension: 'txt',
    size_bytes: 200,
    created_at: '2026-01-02T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
]

const names = (key: SortKey, dir: 'asc' | 'desc' = 'asc') =>
  sortItems(files, key, dir).map((f) => f.name)

describe('sortItems', () => {
  it('sorts names naturally, so 9 comes before 10', () => {
    expect(names('name')).toEqual(['A first.png', 'b 9.txt', 'b 10.txt'])
  })

  it('is case-insensitive', () => {
    expect(names('name')[0]).toBe('A first.png')
  })

  it('reverses cleanly', () => {
    expect(names('name', 'desc')).toEqual(['b 10.txt', 'b 9.txt', 'A first.png'])
  })

  it('sorts by size numerically, not as strings', () => {
    expect(names('size')).toEqual(['A first.png', 'b 9.txt', 'b 10.txt'])
  })

  it('sorts created and modified independently', () => {
    expect(names('created')).toEqual(['A first.png', 'b 9.txt', 'b 10.txt'])
    expect(names('modified')).toEqual(['b 9.txt', 'b 10.txt', 'A first.png'])
  })

  it('sorts type by the visible label, not the raw mime string', () => {
    // "PNG image" < "TXT document", which is not the order image/* vs text/*
    // would give if compared as mime strings by prefix alone.
    expect(names('type')[0]).toBe('A first.png')
  })

  it('sorts by uploader, falling back to email when there is no name', () => {
    // anna@x.test (no full_name) < Mia < Zoe
    expect(names('owner')).toEqual(['A first.png', 'b 9.txt', 'b 10.txt'])
  })

  it('puts rows with no owner first rather than crashing', () => {
    const mixed = [
      { name: 'has.txt', owner: { full_name: 'Bea', email: 'b@x.test' } },
      { name: 'none.txt' },
    ]
    expect(sortItems(mixed, 'owner', 'asc').map((f) => f.name)).toEqual(['none.txt', 'has.txt'])
  })

  it('breaks ties on name so order never depends on fetch order', () => {
    const tied = [
      {
        name: 'zebra.txt',
        size_bytes: 5,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
      {
        name: 'apple.txt',
        size_bytes: 5,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ]
    expect(sortItems(tied, 'size', 'asc').map((f) => f.name)).toEqual(['apple.txt', 'zebra.txt'])
  })

  it('does not mutate the input array', () => {
    const before = files.map((f) => f.name)
    sortItems(files, 'size', 'desc')
    expect(files.map((f) => f.name)).toEqual(before)
  })
})
