import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { type SelectableItem, useSelection } from '~/composables/useSelection'

const order = (...ids: string[]): SelectableItem[] =>
  ids.map((id) => ({ id, kind: id.startsWith('d') ? 'folder' : 'file' }))

const click = (opts: Partial<MouseEvent> = {}) =>
  ({ shiftKey: false, metaKey: false, ctrlKey: false, ...opts }) as MouseEvent

function setup(ids = ['d1', 'd2', 'f1', 'f2', 'f3']) {
  const list = ref(order(...ids))
  return { list, sel: useSelection(list) }
}

describe('useSelection', () => {
  it('plain click selects exactly one thing', () => {
    const { sel } = setup()
    sel.handleClick('f1', click())
    sel.handleClick('f2', click())
    expect([...sel.ids.value]).toEqual(['f2'])
  })

  it('plain click on the only selected item clears it', () => {
    const { sel } = setup()
    sel.handleClick('f1', click())
    sel.handleClick('f1', click())
    expect(sel.isEmpty.value).toBe(true)
  })

  it('cmd/ctrl click toggles without disturbing the rest', () => {
    const { sel } = setup()
    sel.handleClick('f1', click())
    sel.handleClick('f3', click({ metaKey: true }))
    expect(sel.count.value).toBe(2)
    sel.handleClick('f1', click({ ctrlKey: true }))
    expect([...sel.ids.value]).toEqual(['f3'])
  })

  it('shift click extends the range in displayed order', () => {
    const { sel } = setup()
    sel.handleClick('d2', click())
    sel.handleClick('f2', click({ shiftKey: true }))
    expect([...sel.ids.value].sort()).toEqual(['d2', 'f1', 'f2'])
  })

  it('shift click extends backwards too', () => {
    const { sel } = setup()
    sel.handleClick('f2', click())
    sel.handleClick('d1', click({ shiftKey: true }))
    expect([...sel.ids.value].sort()).toEqual(['d1', 'd2', 'f1', 'f2'])
  })

  it('shift range follows the CURRENT sort, not insertion order', () => {
    const { list, sel } = setup()
    sel.handleClick('d1', click())
    // simulate the user re-sorting: the same items in a different order
    list.value = order('f3', 'f2', 'f1', 'd2', 'd1')
    sel.handleClick('f1', click({ shiftKey: true }))
    // d1 is last now, so extending to f1 must cover f1..d1, not the old range
    expect([...sel.ids.value].sort()).toEqual(['d1', 'd2', 'f1'])
  })

  it('splits the selection into folder and file ids for the batch endpoint', () => {
    const { sel } = setup()
    sel.selectAll()
    expect(sel.folderIds.value).toEqual(['d1', 'd2'])
    expect(sel.fileIds.value).toEqual(['f1', 'f2', 'f3'])
  })

  it('exposes `only` for single-selection actions like rename', () => {
    const { sel } = setup()
    sel.handleClick('f1', click())
    expect(sel.only.value).toBe('f1')
    sel.handleClick('f2', click({ metaKey: true }))
    expect(sel.only.value).toBeNull()
  })

  it('right-click keeps a multi-selection the target belongs to', () => {
    const { sel } = setup()
    sel.handleClick('f1', click())
    sel.handleClick('f2', click({ metaKey: true }))
    sel.handleContextMenu('f2')
    expect(sel.count.value).toBe(2)
  })

  it('right-click outside the selection replaces it', () => {
    const { sel } = setup()
    sel.handleClick('f1', click())
    sel.handleClick('f2', click({ metaKey: true }))
    sel.handleContextMenu('d1')
    expect([...sel.ids.value]).toEqual(['d1'])
  })

  it('prune drops ids that no longer exist after a delete', () => {
    const { list, sel } = setup()
    sel.selectAll()
    list.value = order('d1', 'f1')
    sel.prune()
    expect([...sel.ids.value].sort()).toEqual(['d1', 'f1'])
  })
})
