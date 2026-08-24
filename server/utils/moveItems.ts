import type { H3Event } from 'h3'

export interface MoveRequest {
  folderIds: string[]
  fileIds: string[]
  targetFolderId: string
  /** Whether this caller may move this folder out of where it is. */
  mayMoveFolder: (folder: {
    id: string
    owner_id: string
    parent_id: string | null
  }) => Promise<boolean>
  /** Whether this caller may move this file out of the folder it is in. */
  mayMoveFile: (file: { id: string; owner_id: string; folder_id: string }) => Promise<boolean>
}

export interface MoveOutcome {
  moved: number
  skipped: Array<{ id: string; name?: string; reason: string }>
}

/**
 * The rules for moving things, in one place.
 *
 * The drive and the public share view both move items but authorise them
 * differently — a folder owner manages everything in their drive, while someone
 * holding an upload link manages only what they added. Only that decision
 * differs, so it is a callback; the collision handling, the cycle guard and the
 * skip-don't-fail behaviour are shared, because two copies of those would drift
 * and only one of them would be right.
 */
export async function moveItems(event: H3Event, req: MoveRequest): Promise<MoveOutcome> {
  const db = adminDb(event)
  const skipped: MoveOutcome['skipped'] = []
  let moved = 0

  // ── folders ───────────────────────────────────────────────────────────────
  if (req.folderIds.length) {
    const { data: folders } = await db
      .from('folders')
      .select('id, name, parent_id, owner_id')
      .in('id', req.folderIds)
      .is('deleted_at', null)

    const { data: siblings } = await db
      .from('folders')
      .select('name')
      .eq('parent_id', req.targetFolderId)
      .is('deleted_at', null)

    const taken = new Set((siblings ?? []).map((f: any) => f.name.toLowerCase()))

    for (const folder of folders ?? []) {
      if (folder.parent_id === null) {
        skipped.push({ id: folder.id, name: folder.name, reason: 'a drive root cannot be moved' })
        continue
      }
      if (folder.parent_id === req.targetFolderId) {
        skipped.push({ id: folder.id, name: folder.name, reason: 'already there' })
        continue
      }
      if (!(await req.mayMoveFolder(folder))) {
        skipped.push({ id: folder.id, name: folder.name, reason: 'not yours to move' })
        continue
      }

      try {
        await assertMoveIsAcyclic(event, folder.id, req.targetFolderId)
      } catch {
        skipped.push({
          id: folder.id,
          name: folder.name,
          reason: 'cannot be moved into its own subfolder',
        })
        continue
      }

      /*
       * Folders skip on a name collision where files are renamed: two folders
       * of one name in a parent is a state the UI cannot represent, and merging
       * them is a decision nobody asked for.
       */
      if (taken.has(folder.name.toLowerCase())) {
        skipped.push({
          id: folder.id,
          name: folder.name,
          reason: 'a folder with that name is already there',
        })
        continue
      }

      const { error } = await db
        .from('folders')
        .update({ parent_id: req.targetFolderId })
        .eq('id', folder.id)

      if (error) {
        skipped.push({ id: folder.id, name: folder.name, reason: 'could not be moved' })
        continue
      }

      // Claim the name, so two same-named folders in one batch cannot both land.
      taken.add(folder.name.toLowerCase())
      moved++
    }
  }

  // ── files ─────────────────────────────────────────────────────────────────
  if (req.fileIds.length) {
    const { data: files } = await db
      .from('files')
      .select('id, name, folder_id, owner_id')
      .in('id', req.fileIds)
      .is('deleted_at', null)

    for (const file of files ?? []) {
      if (file.folder_id === req.targetFolderId) {
        skipped.push({ id: file.id, name: file.name, reason: 'already there' })
        continue
      }
      if (!(await req.mayMoveFile(file))) {
        skipped.push({ id: file.id, name: file.name, reason: 'not yours to move' })
        continue
      }

      // Renamed rather than skipped: "photo (2).jpg" is what every other file
      // manager does, and losing the move outright is worse.
      const name = await uniqueNameInFolder(db, req.targetFolderId, file.name)

      const { error } = await db
        .from('files')
        .update({ folder_id: req.targetFolderId, name })
        .eq('id', file.id)

      if (error) {
        skipped.push({ id: file.id, name: file.name, reason: 'could not be moved' })
        continue
      }
      moved++
    }
  }

  return { moved, skipped }
}
