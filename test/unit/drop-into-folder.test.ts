import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ITEM_DRAG_MIME, isFileDrag, isInternalDrag } from '~/composables/useItemDrag'

const read = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8')
const drag = (types: string[]) => ({ dataTransfer: { types } }) as unknown as DragEvent

/**
 * Dropping *on* something means "into that thing" everywhere else. Before this,
 * a drop anywhere — including squarely on a subfolder — uploaded into whatever
 * folder happened to be open.
 */
describe('telling the two kinds of drag apart', () => {
  it('recognises files from outside the browser', () => {
    expect(isFileDrag(drag(['Files']))).toBe(true)
    expect(isFileDrag(drag(['Files', 'text/plain']))).toBe(true)
  })

  it('does not mistake an in-app drag for one', () => {
    /*
     * An in-app drag also sets text/plain (some browsers ignore a drag whose
     * only type is custom), so the two must be distinguished by the marker
     * rather than by absence.
     */
    expect(isFileDrag(drag([ITEM_DRAG_MIME, 'text/plain']))).toBe(false)
    expect(isInternalDrag(drag([ITEM_DRAG_MIME]))).toBe(true)
  })

  it('treats a drag with neither as neither', () => {
    expect(isFileDrag(drag(['text/uri-list']))).toBe(false)
    expect(isFileDrag({ dataTransfer: null } as unknown as DragEvent)).toBe(false)
  })
})

describe('folders as upload targets', () => {
  const card = read('app/components/browser/FolderCard.vue')
  const row = read('app/components/browser/ItemRow.vue')
  const drive = read('app/pages/drive/[[id]].vue')

  it('offer themselves for a file drag', () => {
    for (const [name, src] of [
      ['card', card],
      ['row', row],
    ] as const) {
      expect(src, `${name} ignores a file drag`).toMatch(/isFileDrag\(e\) && acceptsFiles\.value/)
    }
  })

  it('never accept files onto a file row', () => {
    expect(row).toMatch(/acceptsFiles = computed\(\(\) => props\.kind === 'folder'\)/)
  })

  it('stop the drop reaching the page handler', () => {
    // Which would upload into the folder being viewed instead.
    for (const [name, src] of [
      ['card', card],
      ['row', row],
    ] as const) {
      const fn = src.slice(src.indexOf('function onDrop('))
      const body = fn.slice(0, fn.indexOf('\n}'))
      expect(body, `${name} lets the drop bubble`).toContain('e.stopPropagation()')
    }
  })

  it('upload into the folder that was dropped on', () => {
    expect(drive).toMatch(/@drop-files="onFilesDroppedInto\(\$event, f\.id\)"/)
    const fn = drive.slice(drive.indexOf('async function onFilesDroppedInto('))
    const body = fn.slice(0, fn.indexOf('\n}'))
    expect(body).toMatch(/startUpload\(collected, targetFolderId\)/)
  })

  it('read the drag before yielding', () => {
    /*
     * A DataTransfer is neutered once the handler awaits anything else, so the
     * entries have to be collected first — this was already learned once in the
     * page's own drop handler.
     */
    const fn = drive.slice(drive.indexOf('async function onFilesDroppedInto('))
    const body = fn.slice(0, fn.indexOf('\n}'))
    expect(body.indexOf('entriesFromDrop')).toBeLessThan(body.indexOf('startUpload'))
  })

  it('still refuse when the caller cannot write there', () => {
    const fn = drive.slice(drive.indexOf('async function onFilesDroppedInto('))
    expect(fn.slice(0, fn.indexOf('\n}'))).toMatch(/!canWrite\.value/)
  })

  it('and the default destination is still the folder on screen', () => {
    expect(drive).toMatch(/const target = into \?\? data\.value\.folder\.id/)
  })
})
