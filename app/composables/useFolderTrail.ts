interface KnownFolder {
  name: string
  parentId: string | null
  /** Set when the folder belongs to another account (an admin browsing). */
  ownerLabel?: string | null
}

/**
 * Remembers folder names and parents, so the breadcrumb survives a navigation.
 *
 * The listing is fetched per folder with its own cache key, which means `data`
 * is null for the whole of the first render after a click — and the breadcrumb,
 * built entirely from `data`, collapsed to just "My Drive". You would click
 * three folders deep and watch the trail vanish and reappear.
 *
 * Every listing hands us the names and parents of the folder, its ancestors and
 * its children, which is exactly enough to rebuild the trail for anywhere the
 * user can click to next.
 */
export function useFolderTrail() {
  const known = useState<Record<string, KnownFolder>>('folder-trail', () => ({}))

  /** Records everything a listing response tells us about folder ancestry. */
  function remember(listing: any) {
    if (!listing?.folder?.id) return
    const next = { ...known.value }

    const ownerLabel = listing.folder.belongsTo
      ? listing.folder.belongsTo.name || listing.folder.belongsTo.email || null
      : null

    next[listing.folder.id] = {
      name: listing.folder.name,
      parentId: listing.folder.parentId ?? null,
      ownerLabel,
    }

    // Ancestors come as an ordered chain, so each one's parent is its
    // predecessor and the trail can be walked without another request.
    const chain: { id: string; name: string }[] = listing.breadcrumbs ?? []
    chain.forEach((crumb, i) => {
      next[crumb.id] = {
        name: crumb.name,
        parentId: i === 0 ? null : (chain[i - 1]!.id ?? null),
        ownerLabel,
      }
    })

    // Children: the folders the user is about to click into.
    for (const child of listing.folders ?? []) {
      next[child.id] = { name: child.name, parentId: listing.folder.id, ownerLabel }
    }

    known.value = next
  }

  /**
   * The chain from a root down to `id`, or null when it is not known yet.
   *
   * Gives up rather than guessing: half a trail is more confusing than the
   * root alone.
   */
  function trailFor(id: string | null | undefined): { id: string; name: string }[] | null {
    if (!id || id === 'root') return null

    const out: { id: string; name: string }[] = []
    let cursor: string | null = id
    // Bounded, in case a bad parent chain ever forms a cycle.
    for (let hops = 0; cursor && hops < 64; hops++) {
      const entry: KnownFolder | undefined = known.value[cursor]
      if (!entry) return null
      out.unshift({ id: cursor, name: entry.name })
      cursor = entry.parentId
    }
    return out.length ? out : null
  }

  function ownerLabelFor(id: string | null | undefined) {
    return (id && known.value[id]?.ownerLabel) || null
  }

  return { known, remember, trailFor, ownerLabelFor }
}
