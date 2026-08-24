/**
 * Keyboard shortcuts for the drive.
 *
 * A file manager without them is conspicuous: Delete, F2, ⌘A and Escape are the
 * four keys anyone tries first, and cut/paste is how people who live in a file
 * manager move things.
 *
 * The rules that keep it from firing at the wrong moment:
 *
 *  - **Never while typing.** A rename field, the search box, any input or
 *    contenteditable — Delete there means "delete a character".
 *  - **Never over a dialog or an open overlay.** A modal is a question waiting
 *    for an answer, and Escape belongs to it.
 *  - **Ctrl and ⌘ together with the key**, so plain letters stay typeable.
 */
interface Handlers {
  /** Whether shortcuts should act at all — false while a modal or viewer is up. */
  enabled: () => boolean
  selectAll: () => void
  clearSelection: () => void
  trash: () => void
  rename: () => void
  open: () => void
  cut: () => void
  paste: () => void
}

function typingInto(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null

  /*
   * Not every keydown target is an element — a key pressed with nothing focused
   * arrives with `window` as the target, and `window.closest` is undefined. That
   * threw, and a throw in this listener silently kills every shortcut.
   */
  if (!el || typeof el.closest !== 'function') return false

  const tag = el.tagName
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    el.isContentEditable === true ||
    // The field may be a child: naive-ui wraps its inputs.
    el.closest('[contenteditable="true"], input, textarea') !== null
  )
}

export function useDriveShortcuts(handlers: Handlers) {
  function onKeydown(e: KeyboardEvent) {
    if (!handlers.enabled()) return
    if (typingInto(e.target)) return

    const mod = e.metaKey || e.ctrlKey

    // ⌘A before the plain keys: 'a' on its own must stay typeable.
    if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault()
      return handlers.selectAll()
    }
    if (mod && e.key.toLowerCase() === 'x') {
      e.preventDefault()
      return handlers.cut()
    }
    if (mod && e.key.toLowerCase() === 'v') {
      e.preventDefault()
      return handlers.paste()
    }
    if (mod) return

    switch (e.key) {
      case 'Delete':
      case 'Backspace':
        /*
         * Backspace as well as Delete: a Mac keyboard's big key is Backspace,
         * and it is the one people press. Only when something is selected, or
         * it would fight the browser's "go back".
         */
        e.preventDefault()
        return handlers.trash()
      case 'F2':
        e.preventDefault()
        return handlers.rename()
      case 'Enter':
        e.preventDefault()
        return handlers.open()
      case 'Escape':
        return handlers.clearSelection()
    }
  }

  onMounted(() => window.addEventListener('keydown', onKeydown))
  onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
}
