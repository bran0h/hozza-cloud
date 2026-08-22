export interface SelectableItem {
  id: string
  kind: 'folder' | 'file'
}

/**
 * Multi-selection with the modifier conventions people already expect from a
 * file manager: plain click replaces, Cmd/Ctrl toggles, Shift extends from the
 * last anchor.
 *
 * `order` is the items as currently displayed — Shift must extend across what
 * the user can see, so it has to follow the active sort, not insertion order.
 */
export function useSelection(order: Ref<SelectableItem[]>) {
  const ids = ref<Set<string>>(new Set())
  const anchor = ref<string | null>(null)

  const count = computed(() => ids.value.size)
  const isEmpty = computed(() => ids.value.size === 0)
  const has = (id: string) => ids.value.has(id)

  const items = computed(() => order.value.filter((i) => ids.value.has(i.id)))
  const folderIds = computed(() => items.value.filter((i) => i.kind === 'folder').map((i) => i.id))
  const fileIds = computed(() => items.value.filter((i) => i.kind === 'file').map((i) => i.id))

  /** The only id when exactly one thing is selected — for rename and open. */
  const only = computed(() => (ids.value.size === 1 ? [...ids.value][0]! : null))

  function replaceWith(id: string) {
    ids.value = new Set([id])
    anchor.value = id
  }

  function toggle(id: string) {
    const next = new Set(ids.value)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    ids.value = next
    anchor.value = id
  }

  function extendTo(id: string) {
    const list = order.value.map((i) => i.id)
    const from = anchor.value ? list.indexOf(anchor.value) : -1
    const to = list.indexOf(id)
    if (to === -1) return
    if (from === -1) return replaceWith(id)

    const [lo, hi] = from < to ? [from, to] : [to, from]
    // Shift extends the existing selection rather than replacing it, matching
    // Finder and Explorer; the anchor deliberately stays put so repeated
    // Shift-clicks grow and shrink the same range.
    const next = new Set(ids.value)
    for (const x of list.slice(lo, hi + 1)) next.add(x)
    ids.value = next
  }

  function handleClick(id: string, e: MouseEvent) {
    if (e.shiftKey) extendTo(id)
    else if (e.metaKey || e.ctrlKey) toggle(id)
    else if (ids.value.size === 1 && ids.value.has(id)) clear()
    else replaceWith(id)
  }

  /** Right-click keeps an existing multi-selection if the target is in it. */
  function handleContextMenu(id: string) {
    if (!ids.value.has(id)) replaceWith(id)
  }

  function selectAll() {
    ids.value = new Set(order.value.map((i) => i.id))
  }

  function clear() {
    ids.value = new Set()
    anchor.value = null
  }

  /** Drop ids that no longer exist, e.g. after a delete or a navigation. */
  function prune() {
    const live = new Set(order.value.map((i) => i.id))
    const next = new Set([...ids.value].filter((id) => live.has(id)))
    if (next.size !== ids.value.size) ids.value = next
  }

  return {
    ids,
    count,
    isEmpty,
    has,
    items,
    folderIds,
    fileIds,
    only,
    handleClick,
    handleContextMenu,
    selectAll,
    clear,
    prune,
    replaceWith,
  }
}
