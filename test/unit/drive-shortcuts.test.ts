import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * A file manager without Delete, F2, ⌘A and Escape is conspicuous — those are
 * the four keys people try first.
 *
 * What makes shortcuts risky is when they fire: Delete inside a rename field
 * means "delete a character", and Escape over a dialog belongs to the dialog.
 */
function harness(overrides: Partial<Record<string, unknown>> = {}) {
  const calls: string[] = []
  const enabled = { value: true }

  const handlers = {
    enabled: () => enabled.value,
    selectAll: () => calls.push('selectAll'),
    clearSelection: () => calls.push('clear'),
    trash: () => calls.push('trash'),
    rename: () => calls.push('rename'),
    open: () => calls.push('open'),
    cut: () => calls.push('cut'),
    paste: () => calls.push('paste'),
    ...overrides,
  }

  const wrapper = mount(
    defineComponent({
      setup() {
        useDriveShortcuts(handlers as never)
        return () =>
          h('div', [h('input', { id: 'field' }), h('div', { id: 'plain', tabindex: '0' })])
      },
    }),
    { attachTo: document.body },
  )

  const press = (key: string, init: KeyboardEventInit = {}, target?: Element) =>
    (target ?? window).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }))

  return { calls, press, enabled, wrapper }
}

describe('drive shortcuts', () => {
  it('acts on the keys people reach for', () => {
    const { calls, press } = harness()
    press('Delete')
    press('F2')
    press('Enter')
    press('Escape')
    expect(calls).toEqual(['trash', 'rename', 'open', 'clear'])
  })

  it('treats Backspace as Delete', () => {
    // The big key on a Mac keyboard is Backspace, and it is the one people press.
    const { calls, press } = harness()
    press('Backspace')
    expect(calls).toEqual(['trash'])
  })

  it('handles select-all, cut and paste with the modifier', () => {
    const { calls, press } = harness()
    press('a', { metaKey: true })
    press('x', { ctrlKey: true })
    press('v', { metaKey: true })
    expect(calls).toEqual(['selectAll', 'cut', 'paste'])
  })

  it('leaves plain letters alone, so names stay typeable', () => {
    const { calls, press } = harness()
    press('a')
    press('x')
    press('v')
    expect(calls).toEqual([])
  })

  it('never fires while typing into a field', () => {
    /*
     * The rename field is an input on this very page. Delete there means "delete
     * a character", and ⌘A means "select the text".
     */
    const { calls, press } = harness()
    const field = document.querySelector('#field')!
    press('Delete', {}, field)
    press('Backspace', {}, field)
    press('a', { metaKey: true }, field)
    press('F2', {}, field)
    expect(calls).toEqual([])
  })

  it('and does nothing at all when disabled', () => {
    // Which is how a dialog, the viewer and the search overlay keep their keys.
    const { calls, press, enabled } = harness()
    enabled.value = false
    press('Delete')
    press('Escape')
    press('a', { metaKey: true })
    expect(calls).toEqual([])
  })

  it('stops listening once the page is gone', () => {
    const { calls, press, wrapper } = harness()
    wrapper.unmount()
    press('Delete')
    expect(calls).toEqual([])
  })
})

describe('how the drive wires them', () => {
  const drive = readFileSync(resolve(__dirname, '../../app/pages/drive/[[id]].vue'), 'utf8')

  it('disables them while anything is on top', () => {
    const call = drive.slice(drive.indexOf('useDriveShortcuts({'))
    const enabled = call.slice(0, call.indexOf('selectAll:'))
    for (const flag of [
      'showMove',
      'showNewFolder',
      'showShare',
      'showDetails',
      'viewerIndex',
      'renaming',
    ]) {
      expect(enabled, `${flag} does not suppress shortcuts`).toContain(flag)
    }
  })

  it('refuses to trash or rename what the caller cannot change', () => {
    // Read-only shares are browsable; the keys must not imply otherwise.
    const call = drive.slice(drive.indexOf('useDriveShortcuts({'))
    expect(call).toMatch(/trash: \(\) => \{\s*if \(canModifySelection\.value\)/)
    expect(call).toMatch(/rename: \(\) => \{\s*if \(canModifySelection\.value/)
  })

  it('keeps the cut selection in page state, not the system clipboard', () => {
    /*
     * The ids mean nothing to another application, and reading the real
     * clipboard needs a permission prompt for no gain.
     */
    expect(drive).toMatch(/const clipboard = ref</)
    expect(drive).not.toMatch(/navigator\.clipboard\.readText/)
  })
})
