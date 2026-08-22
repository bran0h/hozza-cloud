import { formatFileType } from '~/utils/format'

export type SortKey = 'name' | 'type' | 'size' | 'owner' | 'created' | 'modified'
export type SortDir = 'asc' | 'desc'
export type ViewMode = 'grid' | 'list'

export const SORT_LABELS: Record<SortKey, string> = {
  name: 'Name',
  type: 'Type',
  size: 'Size',
  owner: 'Uploaded by',
  created: 'Created',
  modified: 'Modified',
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

  /**
   * Clicking the active column flips direction; clicking a different one
   * switches to it and starts ascending — re-using the previous column's
   * direction makes the first click feel arbitrary.
   */
  function setSort(key: SortKey) {
    if (sortKey.value === key) toggleDir()
    else {
      sortKey.value = key
      sortDir.value = 'asc'
    }
  }

  return { sortKey, sortDir, view, toggleDir, setSort }
}

interface Sortable {
  name: string
  owner?: { full_name?: string | null; email?: string | null } | null
  size_bytes?: string | number
  mime_type?: string
  extension?: string | null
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
  if (key === 'type') {
    // Sort by the label the user can actually see, not the raw mime string —
    // otherwise "PNG image" and "JPEG image" land nowhere near each other.
    return collator.compare(
      formatFileType(a.mime_type ?? '', a.extension ?? null),
      formatFileType(b.mime_type ?? '', b.extension ?? null),
    )
  }
  if (key === 'owner') {
    return collator.compare(ownerLabel(a), ownerLabel(b))
  }
  if (key === 'created') {
    return Date.parse(a.created_at ?? '') - Date.parse(b.created_at ?? '')
  }
  if (key === 'size') {
    // Folders carry no size; fall back to name so they stay in a stable,
    // predictable order rather than shuffling arbitrarily.
    const av = a.size_bytes === undefined ? null : Number(a.size_bytes)
    const bv = b.size_bytes === undefined ? null : Number(b.size_bytes)
    if (av === null && bv === null) return collator.compare(a.name, b.name)
    return (av ?? 0) - (bv ?? 0)
  }
  if (key === 'modified') {
    return (
      Date.parse(a.updated_at ?? a.created_at ?? '') -
      Date.parse(b.updated_at ?? b.created_at ?? '')
    )
  }
  return collator.compare(a.name, b.name)
}

function ownerLabel(x: Sortable): string {
  return x.owner?.full_name || x.owner?.email || ''
}
