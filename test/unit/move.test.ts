import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ITEM_DRAG_MIME, isInternalDrag } from '~/composables/useItemDrag'

const read = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8')

/**
 * An in-app drag and a file dragged in from the desktop arrive at the same
 * handler and look identical unless the in-app one is labelled. Unlabelled,
 * dropping a file you already had **uploaded a second copy of it**.
 */
describe('an in-app drag is not an upload', () => {
  const dragEvent = (types: string[]) => ({ dataTransfer: { types } }) as unknown as DragEvent

  it('recognises a drag that started inside the app', () => {
    expect(isInternalDrag(dragEvent([ITEM_DRAG_MIME, 'text/plain']))).toBe(true)
  })

  it('and a genuine file drop from the desktop', () => {
    expect(isInternalDrag(dragEvent(['Files']))).toBe(false)
    expect(isInternalDrag({ dataTransfer: null } as unknown as DragEvent)).toBe(false)
  })

  it('makes the upload handler stand down for an internal drag', () => {
    const drive = read('app/pages/drive/[[id]].vue')
    const onDrop = drive.slice(drive.indexOf('async function onDrop('))
    const body = onDrop.slice(0, onDrop.indexOf('\n}'))
    expect(body, 'a dropped file would be uploaded again').toMatch(
      /if \(isInternalDrag\(e\)\) return/,
    )
  })

  it('and keeps the upload overlay from appearing over a move', () => {
    const drive = read('app/pages/drive/[[id]].vue')
    const enter = drive.slice(drive.indexOf('function onDragEnter('))
    expect(enter.slice(0, enter.indexOf('\n}'))).toMatch(/isInternalDrag\(e\)/)
  })

  it('only lets folders receive a drop', () => {
    const row = read('app/components/browser/ItemRow.vue')
    // A file is not a destination.
    expect(row).toMatch(/props\.kind === 'folder' && drag\.canDropInto/)
    expect(read('app/components/browser/FileCard.vue')).not.toContain('@drop')
  })

  it('stops the drop from bubbling to the uploader', () => {
    for (const rel of [
      'app/components/browser/FolderCard.vue',
      'app/components/browser/ItemRow.vue',
    ]) {
      const src = read(rel)
      const onDrop = src.slice(src.indexOf('function onDrop('))
      expect(onDrop.slice(0, onDrop.indexOf('\n}')), rel).toContain('e.stopPropagation()')
    }
  })
})

describe('the move endpoint', () => {
  const src = read('server/api/items/move.post.ts')

  it('requires write access to the destination', () => {
    expect(src).toMatch(/requireFolderWrite\(event, body\.targetFolderId\)/)
  })

  it('refuses to move a drive root', () => {
    expect(src).toMatch(/a drive root cannot be moved/)
  })

  it('will not move a folder into its own subtree', () => {
    /*
     * `ancestor_ids` is maintained by a trigger that walks the parent chain, so
     * a folder inside its own subtree makes that walk never terminate — and
     * every query built on the chain is wrong from then on.
     */
    expect(src).toMatch(/assertMoveIsAcyclic/)

    const guard = read('server/utils/moveGuard.ts')
    expect(guard, 'checks self but not descendants').toMatch(/ancestor_ids.*includes\(folderId\)/s)
  })

  it('closes the same hole in the single-item move', () => {
    // The PATCH endpoint rejected dest === self but not dest inside self.
    expect(read('server/api/folders/[id]/index.patch.ts')).toMatch(/assertMoveIsAcyclic/)
  })

  it('only lets the owner move a folder, not an upload-share member', () => {
    // Upload rights let you add to a folder, not rearrange someone else's.
    expect(src).toMatch(/perm !== 'owner'[\s\S]{0,120}not yours to move/)
  })

  it('lets an upload-share member move only their own files', () => {
    expect(src).toMatch(/perm === 'upload' && file\.owner_id === user\.id/)
  })

  it('skips what it cannot move instead of failing the batch', () => {
    // Thirty files onto a folder where one name collides should move
    // twenty-nine and say so.
    expect(src).toMatch(/return \{ moved, skipped \}/)
  })

  it('renames a colliding file rather than dropping it', () => {
    expect(src).toMatch(/uniqueNameInFolder\(db, body\.targetFolderId, file\.name\)/)
  })

  it('claims folder names within the batch', () => {
    // Two folders of the same name in one selection must not both land.
    expect(src).toMatch(/taken\.add\(folder\.name\.toLowerCase\(\)\)/)
  })
})

describe('the move menu', () => {
  const drive = read('app/pages/drive/[[id]].vue')

  it('offers a destination picker and a move up', () => {
    expect(drive).toMatch(/key: 'move'/)
    expect(drive).toMatch(/key: 'move-up'/)
    expect(drive).toMatch(/case 'move':/)
    expect(drive).toMatch(/case 'move-up':/)
  })

  it('hides move-up at a drive root, where there is no parent', () => {
    expect(drive).toMatch(/if \(parentFolderId\.value\) \{[\s\S]{0,120}key: 'move-up'/)
    const parent = drive.slice(drive.indexOf('const parentFolderId'))
    expect(parent.slice(0, parent.indexOf('\n})'))).toMatch(/d\.isRoot/)
  })

  it('moves the whole selection when dragging part of it', () => {
    // And clears the selection when dragging something outside it, so the
    // highlight cannot disagree with what is about to move.
    const start = drive.slice(drive.indexOf('function onDragStart('))
    const body = start.slice(0, start.indexOf('\n}'))
    expect(body).toMatch(/if \(!selection\.has\(id\)\) selection\.clear\(\)/)
  })
})
