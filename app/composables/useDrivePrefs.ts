export type SortKey = 'name' | 'size' | 'modified'
export type SortDir = 'asc' | 'desc'
export type ViewMode = 'grid' | 'list'

export const SORT_LABELS: Record<SortKey, string> = {
  name: 'Name',
  size: 'Size',
  modified: 'Last modified',
}

/**
 * Cookies rather than localStorage so the server renders the same view the
 * client settles on — otherwise every cold load flashes the default layout
 * before switching.
 */
export function useDrivePrefs() {
  const opts = { sameSite: 'lax', maxAge: 60 * 60 * 24 * 365 } as const

  const sortKey = useCookie<SortKey>('drive-sort', { default: () => 'name', ...opts })
  const sortDir = useCookie<SortDir>('drive-dir', { default: () => 'asc', ...opts })
  const view = useCookie<ViewMode>('drive-view', { default: () => 'grid', ...opts })

  function toggleDir() {
    sortDir.value = sortDir.value === 'asc' ? 'desc' : 'asc'
  }

  return { sortKey, sortDir, view, toggleDir }
}

interface Sortable {
  name: string
  size_bytes?: string | number
  updated_at?: string
  created_at?: string
}

// numeric: true so "photo 10" sorts after "photo 9", not before it
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export function sortItems<T extends Sortable>(items: T[], key: SortKey, dir: SortDir): T[] {
  const sign = dir === 'asc' ? 1 : -1

  return [...items].sort((a, b) => {
    const d = compare(a, b, key)
    // Ties fall back to name so the order never depends on fetch order.
    return (d || collator.compare(a.name, b.name)) * sign
  })
}

function compare<T extends Sortable>(a: T, b: T, key: SortKey): number {
  if (key === 'size') {
    // Folders carry no size; fall back to name so they stay in a stable,
    // predictable order rather than shuffling arbitrarily.
    const av = a.size_bytes === undefined ? null : Number(a.size_bytes)
    const bv = b.size_bytes === undefined ? null : Number(b.size_bytes)
    if (av === null && bv === null) return collator.compare(a.name, b.name)
    return (av ?? 0) - (bv ?? 0)
  }
  if (key === 'modified') {
    return Date.parse(a.updated_at ?? a.created_at ?? '')
      - Date.parse(b.updated_at ?? b.created_at ?? '')
  }
  return collator.compare(a.name, b.name)
}
