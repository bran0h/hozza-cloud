/**
 * Whether the search overlay is open.
 *
 * Shared state rather than a prop chain: the header button, the ⌘K shortcut and
 * the overlay itself all live in different components, and the layout is the
 * only thing that renders them together.
 */
export function useSearchOverlay() {
  const open = useState('search-open', () => false)
  return {
    open,
    show: () => (open.value = true),
    hide: () => (open.value = false),
    toggle: () => (open.value = !open.value),
  }
}
