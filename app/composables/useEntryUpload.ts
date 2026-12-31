import { useMessage } from 'naive-ui'
import { directoriesIn, type UploadEntry } from '~/utils/directoryUpload'

/** The tree endpoint takes 500 paths at a time; a photo library has more. */
const TREE_BATCH = 500

/**
 * Uploads what a drop or a folder picker produced, recreating the directory
 * structure first. Shared by the drive and the desktop app's menu bar window.
 */
export function useEntryUpload() {
  const { enqueueTargeted, reportSkipped } = useUploader()
  const message = useMessage()
  const preparing = ref(false)

  /** Resolves true when folders were created, so a listing knows to refresh. */
  async function uploadEntries(entries: UploadEntry[], target: string): Promise<boolean> {
    const dirs = directoriesIn(entries)

    if (!dirs.length) {
      enqueueTargeted(entries.map((en) => ({ file: en.file, folderId: target })))
      return false
    }

    preparing.value = true
    try {
      /*
       * One call per 500 folders rather than one per folder — a photo library is
       * hundreds of directories, and doing it incrementally would be that many
       * round trips before a byte moves. Batched because the endpoint caps a
       * single call at 500 paths, and a library over that limit used to fail the
       * whole upload with a validation error. Sequential and shallowest-first, so
       * a parent is always created before its children.
       */
      const ordered = [...dirs].sort((a, b) => a.split('/').length - b.split('/').length)
      const map: Record<string, string> = {}
      for (let i = 0; i < ordered.length; i += TREE_BATCH) {
        const batch = ordered.slice(i, i + TREE_BATCH)
        Object.assign(
          map,
          await $fetch<Record<string, string>>(`/api/folders/${target}/tree`, {
            method: 'POST',
            body: { paths: batch },
          }),
        )
      }

      const targets: Array<{ file: File; folderId: string }> = []
      const unplaced: Array<{ path: string; reason: string }> = []
      for (const en of entries) {
        const folderId = en.path ? map[en.path] : target
        if (folderId) targets.push({ file: en.file, folderId })
        else
          unplaced.push({
            path: `${en.path}/${en.file.name}`,
            reason: 'Its folder could not be created',
          })
      }

      reportSkipped(unplaced, 'folder')
      if (unplaced.length) {
        message.warning(`${unplaced.length} file(s) were skipped — see the upload report.`)
      }

      enqueueTargeted(targets)
      return true
    } catch (err: any) {
      message.error(err?.data?.message ?? 'Could not create the folder structure')
      return false
    } finally {
      preparing.value = false
    }
  }

  return { preparing, uploadEntries }
}
