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
  /*
   * The rules live in one place so the drive and the share view cannot drift
   * apart — only the "may this caller move this?" decision differs, and that is
   * a callback each endpoint supplies.
   */
  const rules = read('server/utils/moveItems.ts')

  it('requires write access to the destination', () => {
    expect(src).toMatch(/requireFolderWrite\(event, body\.targetFolderId\)/)
  })

  it('refuses to move a drive root', () => {
    expect(rules).toMatch(/a drive root cannot be moved/)
  })

  it('will not move a folder into its own subtree', () => {
    /*
     * `ancestor_ids` is maintained by a trigger that walks the parent chain, so
     * a folder inside its own subtree makes that walk never terminate — and
     * every query built on the chain is wrong from then on.
     */
    expect(rules).toMatch(/assertMoveIsAcyclic/)

    const guard = read('server/utils/moveGuard.ts')
    expect(guard, 'checks self but not descendants').toMatch(/ancestor_ids.*includes\(folderId\)/s)
  })

  it('closes the same hole in the single-item move', () => {
    // The PATCH endpoint rejected dest === self but not dest inside self.
    expect(read('server/api/folders/[id]/index.patch.ts')).toMatch(/assertMoveIsAcyclic/)
  })

  it('only lets the owner move a folder, not an upload-share member', () => {
    // Upload rights let you add to a folder, not rearrange someone else's.
    expect(src).toMatch(/mayMoveFolder:[\s\S]{0,140}=== 'owner'/)
  })

  it('lets an upload-share member move only their own files', () => {
    expect(src).toMatch(/perm === 'upload' && file\.owner_id === user\.id/)
  })

  it('skips what it cannot move instead of failing the batch', () => {
    // Thirty files onto a folder where one name collides should move
    // twenty-nine and say so.
    expect(rules).toMatch(/return \{ moved, skipped \}/)
  })

  it('renames a colliding file rather than dropping it', () => {
    expect(rules).toMatch(/uniqueNameInFolder\(db, req\.targetFolderId, file\.name\)/)
  })

  it('claims folder names within the batch', () => {
    // Two folders of the same name in one selection must not both land.
    expect(rules).toMatch(/taken\.add\(folder\.name\.toLowerCase\(\)\)/)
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

/**
 * Breadcrumbs are the only way to move something *up* without navigating away
 * first — and navigating away loses the selection on the way.
 */
describe('breadcrumbs receive drops', () => {
  for (const rel of ['app/pages/drive/[[id]].vue', 'app/pages/s/[token]/[[id]].vue']) {
    const src = read(rel)

    it(`${rel} accepts a drop on a crumb`, () => {
      expect(src).toMatch(/@dragover="onCrumbDragOver/)
      expect(src).toMatch(/@drop="onCrumbDrop/)
    })

    it(`${rel} does not offer the folder already open as a destination`, () => {
      // The server would report it as "already there"; better not to invite it.
      const over = src.slice(src.indexOf('function onCrumbDragOver('))
      // `folder?.id` on the share page, since a file share has no folder at all.
      expect(over.slice(0, over.indexOf('\n}'))).toMatch(/data\.value\?\.folder\??\.id/)
    })

    it(`${rel} highlights the crumb with CSS, not a utility`, () => {
      // The class lands on a naive-ui component root, where a utility loses to
      // its own unlayered rules.
      expect(src).toMatch(/\.is-crumb-target\s*\{/)
    })
  }
})

/**
 * The share view moves things too, but inside the share and only what the
 * visitor added — a link is not an invitation to reorganise someone's drive.
 */
describe('moving inside a share', () => {
  const src = read('server/api/share/[token]/move.post.ts')
  const page = read('app/pages/s/[token]/[[id]].vue')

  it('needs an upload link and an account', () => {
    expect(src).toMatch(/requireUploadShare\(share\)/)
    expect(src).toMatch(/requireUser\(event\)/)
  })

  it('checks both ends against the shared subtree', () => {
    // Otherwise a link becomes a way to move files anywhere in the drive.
    const calls = src.match(/assertFolderInShare\(/g) ?? []
    expect(calls.length, 'destination and every source must be checked').toBeGreaterThanOrEqual(3)
  })

  it('only moves what the visitor added', () => {
    expect(src).toMatch(/isOwnedByVisitor\(event, folder\)/)
    expect(src).toMatch(/isOwnedByVisitor\(event, file\)/)
  })

  it('refuses to relocate the shared folder itself', () => {
    // It is the boundary of the share, not an item inside it.
    expect(src).toMatch(/folder\.id === share\.folderId\) return false/)
  })

  it('shares the drive rules rather than restating them', () => {
    expect(src).toMatch(/moveItems\(event, \{/)
  })

  it('does not let a drag imply a move that would be refused', () => {
    const start = page.slice(page.indexOf('function onDragStart('))
    const body = start.slice(0, start.indexOf('\n}'))
    expect(body).toMatch(/needsSignIn\.value \|\| !isMine\(row\)/)
    expect(body).toMatch(/e\.preventDefault\(\)/)
  })

  it('hides move-up at the share root, where up is outside the share', () => {
    expect(page).toMatch(
      /if \(parentFolderId\.value\) options\.push\(\{ label: 'Move up one folder'/,
    )
  })

  it('treats an in-app drag as a move, not an upload', () => {
    const onDrop = page.slice(page.indexOf('async function onDrop('))
    expect(onDrop.slice(0, onDrop.indexOf('\n}'))).toMatch(/if \(isInternalDrag\(e\)\) return/)
  })
})

/**
 * The highlight must never appear when nothing is being dragged.
 *
 * It did: `crumbOver` is null with no drag in progress, and a crumb's id is
 * also null before the listing arrives, so comparing them directly was
 * `null === null` — "My Drive" rendered outlined and filled blue on every first
 * load, as though something were hovering over it.
 */
describe('the crumb highlight needs a real target', () => {
  for (const rel of ['app/pages/drive/[[id]].vue', 'app/pages/s/[token]/[[id]].vue']) {
    const src = read(rel)

    it(`${rel} compares through a guard, not directly`, () => {
      expect(src).toMatch(/'is-crumb-target': isCrumbTarget\(/)
      // The bare comparison is what produced null === null.
      expect(src).not.toMatch(/'is-crumb-target': crumbOver ===/)
    })

    it(`${rel} requires the target to exist`, () => {
      const fn = src.slice(src.indexOf('function isCrumbTarget('))
      const body = fn.slice(0, fn.indexOf('\n}'))
      expect(body).toMatch(/!== null/)
    })
  }

  it('is false with nothing dragging, and true only for the hovered crumb', () => {
    // The logic itself, independent of the pages.
    const isCrumbTarget = (over: string | null, target: string | null) =>
      target !== null && over === target

    expect(isCrumbTarget(null, null), 'highlighted with no drag at all').toBe(false)
    expect(isCrumbTarget(null, 'folder-1')).toBe(false)
    expect(isCrumbTarget('folder-1', null)).toBe(false)
    expect(isCrumbTarget('folder-1', 'folder-2')).toBe(false)
    expect(isCrumbTarget('folder-1', 'folder-1')).toBe(true)
  })
})
