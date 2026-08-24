/**
 * The MIME type an in-app drag carries.
 *
 * Load-bearing: without it a dragged file looked exactly like a file dragged in
 * from the desktop, so dropping an item you already had **re-uploaded it**. The
 * upload handler now bails out whenever this type is present, and folders only
 * accept a drop that carries it.
 *
 * `DataTransfer.types` is readable during `dragover` (the payload itself is
 * not), which is what makes the distinction possible before the drop lands.
 */
export const ITEM_DRAG_MIME = 'application/x-hozza-items'

export interface DragPayload {
  fileIds: string[]
  folderIds: string[]
}

/** True when this drag started inside the app rather than from the desktop. */
export function isInternalDrag(e: DragEvent): boolean {
  return Array.from(e.dataTransfer?.types ?? []).includes(ITEM_DRAG_MIME)
}

/**
 * True when the drag carries files from outside the browser.
 *
 * `types` includes 'Files' during dragover, where the files themselves are not
 * yet readable — which is exactly when a folder has to decide whether to offer
 * itself as a destination.
 */
export function isFileDrag(e: DragEvent): boolean {
  const types = Array.from(e.dataTransfer?.types ?? [])
  return types.includes('Files') && !types.includes(ITEM_DRAG_MIME)
}

export function useItemDrag() {
  /*
   * What is being dragged, mirrored in module state.
   *
   * The payload cannot be read back during `dragover`, so a folder deciding
   * whether to highlight itself has no way to ask "is this one of the things I
   * would receive?" — it would offer itself as a destination for its own
   * contents. This is how it knows.
   */
  const payload = useState<DragPayload | null>('drag-payload', () => null)

  function start(e: DragEvent, items: DragPayload) {
    if (!e.dataTransfer) return
    payload.value = items
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData(ITEM_DRAG_MIME, JSON.stringify(items))
    // Some browsers ignore a drag whose only type is a custom one.
    e.dataTransfer.setData('text/plain', '')
  }

  function end() {
    payload.value = null
  }

  function read(e: DragEvent): DragPayload | null {
    const raw = e.dataTransfer?.getData(ITEM_DRAG_MIME)
    if (!raw) return null
    try {
      const parsed = JSON.parse(raw)
      return {
        fileIds: Array.isArray(parsed.fileIds) ? parsed.fileIds : [],
        folderIds: Array.isArray(parsed.folderIds) ? parsed.folderIds : [],
      }
    } catch {
      return null
    }
  }

  /** Whether a folder should offer itself as a destination for this drag. */
  function canDropInto(folderId: string): boolean {
    const p = payload.value
    if (!p) return false
    // Dropping a folder into itself is the one case worth refusing up front;
    // the server also refuses a move into a descendant, which the client cannot
    // know without the tree.
    return !p.folderIds.includes(folderId)
  }

  const isDragging = computed(() => payload.value !== null)

  return { payload, isDragging, start, end, read, canDropInto }
}
